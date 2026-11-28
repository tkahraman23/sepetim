import type { Prisma } from '../generated/prisma/client.js';
import { demoDeliverySchedule } from './demo-delivery.js';

export const orderFields = {
  id: true,
  status: true,
  currency: true,
  totalAmount: true,
  deliveryAddress: true,
  createdAt: true,
  refundRequestedAt: true,
  refundedAt: true,
  payment: {
    select: {
      id: true,
      outcome: true,
      method: true,
      providerPaymentId: true,
      amount: true,
      currency: true,
      processedAt: true,
      demoOutForDeliveryAt: true,
      demoDeliveredAt: true,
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

function deliveryDto({ status, payment }: StoredOrder) {
  if (
    status !== 'PAID' ||
    payment?.method !== 'IYZICO_SANDBOX' ||
    payment.outcome !== 'APPROVED'
  )
    return null;

  const startedAt = payment.processedAt;
  // Older approved payments have no saved schedule and use the original defaults.
  const schedule =
    payment.demoOutForDeliveryAt && payment.demoDeliveredAt
      ? {
          demoOutForDeliveryAt: payment.demoOutForDeliveryAt,
          demoDeliveredAt: payment.demoDeliveredAt,
        }
      : demoDeliverySchedule(startedAt);
  const { demoOutForDeliveryAt, demoDeliveredAt } = schedule;
  const now = Date.now();

  return {
    status:
      now >= demoDeliveredAt.getTime()
        ? ('DELIVERED' as const)
        : now >= demoOutForDeliveryAt.getTime()
          ? ('OUT_FOR_DELIVERY' as const)
          : ('PREPARING' as const),
    startedAt: startedAt.toISOString(),
    outForDeliveryAt: demoOutForDeliveryAt.toISOString(),
    deliveredAt: demoDeliveredAt.toISOString(),
  };
}

export function toDto(order: StoredOrder) {
  return {
    id: order.id,
    status: order.status,
    currency: order.currency,
    totalAmount: order.totalAmount.toFixed(2),
    deliveryAddress: order.deliveryAddress,
    createdAt: order.createdAt.toISOString(),
    delivery: deliveryDto(order),
    ...(order.refundRequestedAt
      ? {
          refund: {
            status: order.refundedAt
              ? ('REFUNDED' as const)
              : ('REQUESTED' as const),
            requestedAt: order.refundRequestedAt.toISOString(),
            completedAt: order.refundedAt?.toISOString() ?? null,
          },
        }
      : {}),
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
