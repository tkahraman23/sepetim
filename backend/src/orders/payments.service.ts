import {
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import type { PaymentOutcomeInput } from './orders.input.js';
import { toDto } from './orders.view.js';
import { restoreOrderStock } from './orders.stock.js';

@Injectable()
export class PaymentsService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  simulate(
    userId: number,
    orderId: string,
    idempotencyKey: string,
    outcome: PaymentOutcomeInput,
  ) {
    if (process.env.ENABLE_PAYMENT_SIMULATION !== 'true')
      throw new NotFoundException('Ödeme yöntemi bulunamadı.');
    return this.prisma.$transaction(
      async (tx) => {
        // Uses the same account-first lock order as checkout and address mutations.
        const users = await tx.$queryRaw<
          Array<{ role: string; isActive: boolean }>
        >`
        SELECT "role"::text AS "role", "is_active" AS "isActive"
        FROM "users" WHERE "id" = ${userId} FOR UPDATE
      `;
        if (!users[0]?.isActive)
          throw new UnauthorizedException('Oturumun geçerli değil.');
        if (users[0].role !== 'CUSTOMER')
          throw new ForbiddenException('Müşteri hesabı gerekli.');
        const owned = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT "id" FROM "orders"
        WHERE "id" = ${orderId}::uuid AND "user_id" = ${userId} FOR UPDATE
      `;
        if (owned.length === 0)
          throw new NotFoundException('Sipariş bulunamadı.');
        const order = await tx.order.findUniqueOrThrow({
          where: { id: orderId },
          include: {
            items: { orderBy: { id: 'asc' } },
            payment: true,
            iyzicoCheckout: true,
          },
        });
        if (order.iyzicoCheckout)
          throw new ConflictException('Bu sipariş iyzico ile ödenmelidir.');
        if (order.payment) {
          if (
            order.payment.idempotencyKey === idempotencyKey &&
            order.payment.outcome === outcome
          )
            return toDto(order);
          throw new ConflictException(
            'Bu siparişin ödeme sonucu zaten kesinleşti. Sipariş detayını yenilemelisin.',
          );
        }
        if (order.status !== 'PENDING_PAYMENT')
          throw new ConflictException('Bu sipariş ödeme beklemiyor.');

        if (outcome === 'DECLINED') await restoreOrderStock(tx, order.items);

        await tx.payment.create({
          data: {
            orderId,
            idempotencyKey,
            outcome,
            amount: order.totalAmount,
            currency: order.currency,
          },
        });
        const completed = await tx.order.update({
          where: { id: orderId },
          data: { status: outcome === 'APPROVED' ? 'PAID' : 'PAYMENT_FAILED' },
          include: { items: { orderBy: { id: 'asc' } }, payment: true },
        });
        return toDto(completed);
      },
      { maxWait: 5_000, timeout: 15_000 },
    );
  }
}
