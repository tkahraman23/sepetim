import { timingSafeEqual } from 'node:crypto';
import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { IyzicoClient } from './iyzico.client.js';
import { readIyzicoConfig } from './iyzico.config.js';
import { restoreOrderStock } from './orders.stock.js';
import { toDto } from './orders.view.js';

const includeOrder = {
  items: { orderBy: { id: 'asc' as const } },
  payment: true,
  iyzicoCheckout: true,
  user: { select: { id: true, name: true, email: true } },
} satisfies Prisma.OrderInclude;
type FullOrder = Prisma.OrderGetPayload<{ include: typeof includeOrder }>;
type ProviderResult = Awaited<ReturnType<IyzicoClient['retrieve']>>;

function exactCents(value: string): bigint {
  if (typeof value !== 'string' || !/^\d+(?:\.\d+)?$/.test(value))
    throw new BadGatewayException('Ödeme tutarı doğrulanamadı.');
  const [whole, raw = ''] = value.split('.');
  const fraction = raw.replace(/0+$/, '');
  if (fraction.length > 2)
    throw new BadGatewayException('Ödeme tutarı doğrulanamadı.');
  return BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'));
}

function equalToken(expected: string, received: string): boolean {
  const a = Buffer.from(expected);
  const b = Buffer.from(received);
  return a.length === b.length && timingSafeEqual(a, b);
}

function addressSnapshot(value: Prisma.JsonValue) {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    throw new BadRequestException('Sipariş adresi geçersiz.');
  const fields = [
    'recipientName',
    'phone',
    'city',
    'district',
    'neighborhood',
    'addressLine',
  ] as const;
  const strings: Record<string, string> = {};
  for (const key of fields) {
    const field = value[key];
    if (typeof field !== 'string' || field.length === 0)
      throw new BadRequestException('Sipariş adresi geçersiz.');
    strings[key] = field;
  }
  return strings;
}

@Injectable()
export class IyzicoCheckoutService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(IyzicoClient) private readonly iyzico: IyzicoClient,
  ) {}

  private async lockUser(
    tx: Prisma.TransactionClient,
    userId: number,
    requireCustomer: boolean,
  ) {
    const users = await tx.$queryRaw<
      Array<{ role: string; isActive: boolean }>
    >`
      SELECT "role"::text AS "role", "is_active" AS "isActive" FROM "users"
      WHERE "id" = ${userId} FOR UPDATE
    `;
    if (!users[0] || (requireCustomer && !users[0].isActive))
      throw new UnauthorizedException('Oturumun geçerli değil.');
    if (requireCustomer && users[0].role !== 'CUSTOMER')
      throw new ForbiddenException('Müşteri hesabı gerekli.');
  }

  private async lockOrder(
    tx: Prisma.TransactionClient,
    userId: number,
    id: string,
  ): Promise<FullOrder> {
    const found = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT "id" FROM "orders" WHERE "id" = ${id}::uuid AND "user_id" = ${userId} FOR UPDATE
    `;
    if (found.length === 0) throw new NotFoundException('Sipariş bulunamadı.');
    return tx.order.findUniqueOrThrow({ where: { id }, include: includeOrder });
  }

  private view(order: FullOrder) {
    const session = order.iyzicoCheckout;
    if (!session)
      throw new NotFoundException('İyzico ödeme oturumu bulunamadı.');
    const completed = order.status !== 'PENDING_PAYMENT';
    const expired =
      session.expiresAt !== null && session.expiresAt.getTime() <= Date.now();
    return {
      orderId: order.id,
      status: completed ? ('COMPLETED' as const) : session.status,
      paymentPageUrl:
        !completed && !expired && session.status === 'READY'
          ? session.paymentPageUrl
          : null,
      expiresAt: session.expiresAt?.toISOString() ?? null,
      message: completed
        ? null
        : session.status === 'UNKNOWN'
          ? 'Ödeme sayfasının hazırlanma sonucu doğrulanamadı. Yeni ödeme oturumu oluşturulmadı.'
          : session.status === 'INITIALIZING'
            ? 'İyzico test ödeme sayfası hazırlanıyor.'
            : expired
              ? 'Ödeme sayfasının süresi dolmuş. Siparişin ödeme sonucunu kontrol etmelisin.'
              : null,
      order: toDto(order),
    };
  }

  private async owned(userId: number, id: string): Promise<FullOrder> {
    const order = await this.prisma.order.findFirst({
      where: { id, userId },
      include: includeOrder,
    });
    if (!order) throw new NotFoundException('Sipariş bulunamadı.');
    return order;
  }

  async find(userId: number, id: string) {
    return this.view(await this.owned(userId, id));
  }

  private payload(
    order: FullOrder,
    sessionId: string,
    callbackBaseUrl: string,
    ip: string,
  ): Record<string, unknown> {
    if (exactCents(order.totalAmount.toFixed(2)) <= 0n)
      throw new BadRequestException(
        'İyzico test ödemesi için sipariş tutarı sıfırdan büyük olmalı.',
      );
    const address = addressSnapshot(order.deliveryAddress);
    const parts = order.user.name.trim().split(/\s+/);
    const name = parts[0] || 'Sepetim';
    const surname = parts.slice(1).join(' ') || 'Müşteri';
    const fullAddress = [
      address.neighborhood,
      address.addressLine,
      address.district,
    ].join(', ');
    const delivery = {
      contactName: address.recipientName,
      city: address.city,
      country: 'Turkey',
      address: fullAddress,
    };
    return {
      locale: 'tr',
      conversationId: sessionId,
      price: order.totalAmount.toFixed(2),
      paidPrice: order.totalAmount.toFixed(2),
      currency: 'TRY',
      basketId: order.id,
      paymentGroup: 'PRODUCT',
      enabledInstallments: [1],
      callbackUrl: callbackBaseUrl + '/payments/iyzico/callback/' + sessionId,
      buyer: {
        id: String(order.user.id),
        name,
        surname,
        email: order.user.email,
        gsmNumber: address.phone,
        // Official sample identity value, used only by the hardcoded sandbox provider.
        identityNumber: '74300864791',
        registrationAddress: fullAddress,
        city: address.city,
        country: 'Turkey',
        ip,
      },
      shippingAddress: delivery,
      billingAddress: delivery,
      basketItems: order.items.map((item) => ({
        id: String(item.originalProductId),
        name: item.name,
        category1: 'Market',
        itemType: 'PHYSICAL',
        price: item.lineTotal.toFixed(2),
      })),
    };
  }

  async initialize(userId: number, id: string, key: string, ip: string) {
    const config = readIyzicoConfig();
    const claim = await this.prisma.$transaction(
      async (tx) => {
        await this.lockUser(tx, userId, true);
        const order = await this.lockOrder(tx, userId, id);
        if (order.status !== 'PENDING_PAYMENT' || order.payment)
          throw new ConflictException('Bu sipariş yeni ödeme beklemiyor.');
        if (order.iyzicoCheckout) {
          if (order.iyzicoCheckout.idempotencyKey !== key)
            throw new ConflictException(
              'Bu sipariş için ödeme oturumu zaten var. Oturumunu yeniden yükle.',
            );
          return { initialize: false as const, order, payload: null };
        }
        // Validate required snapshots before creating an initialization claim.
        addressSnapshot(order.deliveryAddress);
        if (exactCents(order.totalAmount.toFixed(2)) <= 0n)
          throw new BadRequestException(
            'İyzico test ödemesi için tutar sıfırdan büyük olmalı.',
          );
        const session = await tx.iyzicoCheckout.create({
          data: { orderId: id, idempotencyKey: key },
        });
        const payload = this.payload(
          order,
          session.id,
          config.callbackBaseUrl,
          ip,
        );
        return {
          initialize: true as const,
          order: { ...order, iyzicoCheckout: session },
          payload,
        };
      },
      { maxWait: 5_000, timeout: 15_000 },
    );
    if (!claim.initialize) return this.view(claim.order);

    // Provider initialization is not idempotent: a durable claim prevents automatic duplicate requests.
    try {
      const response = await this.iyzico.initialize(claim.payload);
      if (
        response.conversationId !== claim.order.iyzicoCheckout.id ||
        !Number.isInteger(response.tokenExpireTime) ||
        response.tokenExpireTime < 1 ||
        response.tokenExpireTime > 86_400
      ) {
        throw new BadGatewayException('Ödeme oturumu doğrulanamadı.');
      }
      await this.prisma.iyzicoCheckout.updateMany({
        where: { id: claim.order.iyzicoCheckout.id, status: 'INITIALIZING' },
        data: {
          status: 'READY',
          token: response.token,
          paymentPageUrl: response.paymentPageUrl,
          expiresAt: new Date(Date.now() + response.tokenExpireTime * 1000),
        },
      });
    } catch {
      await this.prisma.iyzicoCheckout.updateMany({
        where: { id: claim.order.iyzicoCheckout.id, status: 'INITIALIZING' },
        data: { status: 'UNKNOWN' },
      });
    }
    return this.find(userId, id);
  }

  async verify(userId: number, id: string) {
    const order = await this.owned(userId, id);
    return this.verifyStored(order);
  }

  private async verifyStored(order: FullOrder) {
    const session = order.iyzicoCheckout;
    if (!session)
      throw new NotFoundException('İyzico ödeme oturumu bulunamadı.');
    if (order.status !== 'PENDING_PAYMENT' || !session.token)
      return this.view(order);
    const result = await this.iyzico.retrieve(session.token, session.id);
    return this.finalize(order.userId, order.id, session.id, result);
  }

  private async finalize(
    userId: number,
    id: string,
    sessionId: string,
    result: ProviderResult,
  ) {
    return this.prisma.$transaction(
      async (tx) => {
        // A provider callback still reconciles a submitted payment if its account was later disabled.
        await this.lockUser(tx, userId, false);
        const order = await this.lockOrder(tx, userId, id);
        const session = order.iyzicoCheckout;
        if (!session || session.id !== sessionId)
          throw new NotFoundException('Ödeme oturumu bulunamadı.');
        if (order.status !== 'PENDING_PAYMENT') return this.view(order);
        if (
          !session.token ||
          result.token !== session.token ||
          result.conversationId !== session.id ||
          result.basketId !== order.id ||
          result.currency !== order.currency ||
          exactCents(result.price) !==
            exactCents(order.totalAmount.toFixed(2)) ||
          exactCents(result.paidPrice) !==
            exactCents(order.totalAmount.toFixed(2)) ||
          !/^[A-Za-z0-9_-]{1,100}$/.test(result.paymentId) ||
          ![-1, 0, 1].includes(result.fraudStatus)
        ) {
          throw new BadGatewayException(
            'İyzico ödeme sonucu siparişle eşleştirilemedi.',
          );
        }
        const success =
          result.paymentStatus === 'SUCCESS' && result.fraudStatus === 1;
        const failure =
          result.paymentStatus === 'FAILURE' ||
          (result.paymentStatus === 'SUCCESS' && result.fraudStatus === -1);
        if (!success && !failure) return this.view(order);
        if (failure) await restoreOrderStock(tx, order.items);
        await tx.payment.create({
          data: {
            orderId: order.id,
            idempotencyKey: session.idempotencyKey,
            method: 'IYZICO_SANDBOX',
            providerPaymentId: result.paymentId,
            outcome: success ? 'APPROVED' : 'DECLINED',
            amount: order.totalAmount,
            currency: order.currency,
          },
        });
        await tx.iyzicoCheckout.update({
          where: { id: session.id },
          data: { status: 'COMPLETED' },
        });
        const completed = await tx.order.update({
          where: { id: order.id },
          data: { status: success ? 'PAID' : 'PAYMENT_FAILED' },
          include: includeOrder,
        });
        return this.view(completed);
      },
      { maxWait: 5_000, timeout: 15_000 },
    );
  }

  async callback(sessionId: string, token: string): Promise<string> {
    const session = await this.prisma.iyzicoCheckout.findUnique({
      where: { id: sessionId },
      include: { order: { include: includeOrder } },
    });
    if (!session?.token || !equalToken(session.token, token))
      throw new NotFoundException('Ödeme dönüşü bulunamadı.');
    try {
      await this.verifyStored(session.order);
    } catch {
      // Browser return is not proof of payment; the customer can retry the same server verification.
    }
    return (
      readIyzicoConfig().appOrigin +
      '/?paymentOrderId=' +
      encodeURIComponent(session.orderId)
    );
  }
}
