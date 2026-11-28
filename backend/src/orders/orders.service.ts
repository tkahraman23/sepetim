import { createHash } from 'node:crypto';
import {
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { OrderInput } from './orders.input.js';
import { orderFields, toDto } from './orders.view.js';

type LockedProduct = {
  id: number;
  name: string;
  slug: string;
  price: string;
  unitCost: string | null;
  stock: number;
  isActive: boolean;
};

function money(cents: bigint): string {
  return (
    (cents / 100n).toString() + '.' + (cents % 100n).toString().padStart(2, '0')
  );
}

function cents(value: string): bigint {
  const [whole, fraction = ''] = value.split('.');
  return BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'));
}

@Injectable()
export class OrdersService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  async findAll(userId: number) {
    const orders = await this.prisma.order.findMany({
      where: { userId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: orderFields,
    });
    return orders.map(toDto);
  }

  async findOne(userId: number, id: string) {
    const order = await this.prisma.order.findFirst({
      where: { id, userId },
      select: orderFields,
    });
    if (!order) throw new NotFoundException('Sipariş bulunamadı.');
    return toDto(order);
  }

  create(userId: number, idempotencyKey: string, input: OrderInput) {
    const requestHash = createHash('sha256')
      .update(JSON.stringify(input))
      .digest('hex');
    return this.prisma.$transaction(
      async (tx) => {
        // Shares the address mutation lock; the snapshot and same-key replay stay consistent.
        const accounts = await tx.$queryRaw<
          Array<{ role: string; isActive: boolean }>
        >`
        SELECT "role"::text AS "role", "is_active" AS "isActive"
        FROM "users" WHERE "id" = ${userId} FOR UPDATE
      `;
        if (!accounts[0]?.isActive)
          throw new UnauthorizedException('Oturumun geçerli değil.');
        if (accounts[0].role !== 'CUSTOMER')
          throw new ForbiddenException('Müşteri hesabı gerekli.');

        const existing = await tx.order.findUnique({
          where: { userId_idempotencyKey: { userId, idempotencyKey } },
          select: { ...orderFields, requestHash: true },
        });
        if (existing) {
          if (existing.requestHash !== requestHash) {
            throw new ConflictException(
              'Bu sipariş anahtarı farklı bir sepet için kullanılmış.',
            );
          }
          return toDto(existing);
        }

        const cart =
          input.cartVersion === undefined
            ? null
            : await tx.cart.findUnique({
                where: { userId },
                select: {
                  version: true,
                  items: { select: { productId: true, quantity: true } },
                },
              });
        if (
          input.cartVersion !== undefined &&
          (!cart || String(cart.version) !== input.cartVersion)
        )
          throw new ConflictException(
            'Sepet başka bir oturumda değişti. Sepeti yenileyip tekrar dene.',
          );
        const cartQuantities = new Map(
          cart?.items.map((item) => [item.productId, item.quantity]),
        );
        if (
          cart &&
          input.items.some(
            (item) => (cartQuantities.get(item.productId) ?? 0) < item.quantity,
          )
        )
          throw new ConflictException(
            'Sipariş ürünleri güncel sepetinle eşleşmiyor.',
          );

        const address = await tx.address.findFirst({
          where: { id: input.addressId, userId },
          select: {
            id: true,
            title: true,
            recipientName: true,
            phone: true,
            city: true,
            district: true,
            neighborhood: true,
            addressLine: true,
            postalCode: true,
          },
        });
        if (!address)
          throw new NotFoundException('Teslimat adresi bulunamadı.');

        // Every checkout acquires product locks in the same order to avoid cross-basket deadlocks.
        const products = await tx.$queryRaw<LockedProduct[]>(Prisma.sql`
        SELECT "id", "name", "slug", "price"::text AS "price", "purchase_price"::text AS "unitCost", "stock", "is_active" AS "isActive"
        FROM "products"
        WHERE "id" IN (${Prisma.join(input.items.map((item) => item.productId))})
        ORDER BY "id" FOR UPDATE
      `);
        const byId = new Map(products.map((product) => [product.id, product]));
        const snapshots = input.items.map((item) => {
          const product = byId.get(item.productId);
          if (!product?.isActive)
            throw new ConflictException(
              'Sepetindeki bir ürün artık satışta değil. Sepetini yenilemelisin.',
            );
          if (product.stock < item.quantity) {
            throw new ConflictException(
              `${product.name} için yeterli stok yok. Kalan stok: ${product.stock}.`,
            );
          }
          const lineTotal = cents(product.price) * BigInt(item.quantity);
          return {
            productId: product.id,
            originalProductId: product.id,
            name: product.name,
            slug: product.slug,
            quantity: item.quantity,
            unitPrice: product.price,
            unitCost: product.unitCost,
            lineTotal: money(lineTotal),
          };
        });
        const total = snapshots.reduce(
          (sum, item) => sum + cents(item.lineTotal),
          0n,
        );
        for (const item of snapshots) {
          const changed = await tx.product.updateMany({
            where: {
              id: item.productId,
              isActive: true,
              stock: { gte: item.quantity },
            },
            data: { stock: { decrement: item.quantity } },
          });
          if (changed.count !== 1)
            throw new ConflictException(
              'Stok değişti. Sepetini yenileyip tekrar denemelisin.',
            );
        }

        if (cart) {
          for (const item of input.items) {
            const product = byId.get(item.productId)!;
            const remaining =
              Math.min(cartQuantities.get(item.productId) ?? 0, product.stock) -
              item.quantity;
            const where = {
              userId_productId: { userId, productId: item.productId },
            };
            if (remaining > 0)
              await tx.cartItem.update({
                where,
                data: { quantity: remaining },
              });
            else await tx.cartItem.delete({ where });
          }
          await tx.cart.update({
            where: { userId },
            data: { version: { increment: 1 } },
          });
        }

        const order = await tx.order.create({
          data: {
            userId,
            idempotencyKey,
            requestHash,
            totalAmount: money(total),
            deliveryAddress: address,
            items: { create: snapshots },
          },
          select: orderFields,
        });
        return toDto(order);
      },
      { maxWait: 5_000, timeout: 15_000 },
    );
  }
}
