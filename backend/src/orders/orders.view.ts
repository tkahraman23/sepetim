import type { Prisma } from '../generated/prisma/client.js';

export const orderFields = {
  id: true,
  status: true,
  currency: true,
  totalAmount: true,
  deliveryAddress: true,
  createdAt: true,
  payment: {
    select: {
      id: true,
      outcome: true,
      method: true,
      amount: true,
      currency: true,
      processedAt: true,
    },
  },
  items: {
    orderBy: { id: 'asc' as const },
    select: {
      originalProductId: true,
      name: true,
      slug: true,
      quantity: true,
      unitPrice: true,
      lineTotal: true,
    },
  },
} satisfies Prisma.OrderSelect;

type StoredOrder = Prisma.OrderGetPayload<{ select: typeof orderFields }>;
export function toDto(order: StoredOrder) {
  return {
    id: order.id,
    status: order.status,
    currency: order.currency,
    totalAmount: order.totalAmount.toFixed(2),
    deliveryAddress: order.deliveryAddress,
    createdAt: order.createdAt.toISOString(),
    payment: order.payment
      ? {
          id: order.payment.id,
          status: order.payment.outcome === 'APPROVED' ? 'SUCCEEDED' : 'FAILED',
          method: order.payment.method,
          amount: order.payment.amount.toFixed(2),
          currency: order.payment.currency,
          processedAt: order.payment.processedAt.toISOString(),
        }
      : null,
    items: order.items.map((item) => ({
      productId: item.originalProductId,
      name: item.name,
      slug: item.slug,
      quantity: item.quantity,
      unitPrice: item.unitPrice.toFixed(2),
      lineTotal: item.lineTotal.toFixed(2),
    })),
  };
}
