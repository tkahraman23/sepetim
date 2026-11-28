import { BadRequestException } from '@nestjs/common';
import type { PrismaService } from '../prisma/prisma.service.js';

export type SalesDays = 7 | 30 | 90;

export function parseSalesDays(value: unknown): SalesDays {
  if (value === '7') return 7;
  if (value === '90') return 90;
  if (value === undefined || value === '30') return 30;
  throw new BadRequestException('Rapor aralığı 7, 30 veya 90 gün olmalı.');
}

type DailyRow = {
  date: string;
  revenue: string;
  knownCost: string;
  unknownCostRevenue: string;
  orderCount: bigint;
  soldQuantity: bigint;
  unknownCostQuantity: bigint;
};

type Totals = {
  revenue: bigint;
  knownCost: bigint;
  unknownCostRevenue: bigint;
  orderCount: bigint;
  soldQuantity: bigint;
  unknownCostQuantity: bigint;
};

function cents(value: string): bigint {
  const [whole, fraction = ''] = value.split('.');
  return BigInt(whole + fraction.padEnd(2, '0'));
}

function money(value: bigint): string {
  const absolute = value < 0n ? -value : value;
  const sign = value < 0n ? '-' : '';
  return (
    sign + absolute / 100n + '.' + (absolute % 100n).toString().padStart(2, '0')
  );
}

function metrics(total: Totals) {
  return {
    revenue: money(total.revenue),
    knownCost: money(total.knownCost),
    knownGrossProfit: money(
      total.revenue - total.unknownCostRevenue - total.knownCost,
    ),
    unknownCostRevenue: money(total.unknownCostRevenue),
    orderCount: Number(total.orderCount),
    soldQuantity: Number(total.soldQuantity),
    unknownCostQuantity: Number(total.unknownCostQuantity),
  };
}

export async function buildSalesReport(
  prisma: PrismaService,
  days: SalesDays,
  now = new Date(),
) {
  const timeZone = 'Europe/Istanbul';
  const daysAgo = days - 1;
  const rows = await prisma.$queryRaw<DailyRow[]>`
    WITH bounds AS (
      SELECT (${now}::timestamptz AT TIME ZONE ${timeZone})::date AS today
    ), days AS (
      SELECT bounds.today - offsets.days_ago AS day
      FROM bounds CROSS JOIN generate_series(0, ${daysAgo}::int) AS offsets(days_ago)
    ), paid_orders AS (
      SELECT p.order_id, (p.processed_at AT TIME ZONE ${timeZone})::date AS day
      FROM payments p
      JOIN orders o ON o.id = p.order_id
      CROSS JOIN bounds
      WHERE o.status = 'PAID'
        AND p.outcome = 'APPROVED'
        AND p.method IN ('IYZICO_SANDBOX', 'SIMULATION')
        AND o.currency = 'TRY' AND p.currency = 'TRY'
        AND p.processed_at >= ((bounds.today - ${daysAgo}::int)::timestamp AT TIME ZONE ${timeZone})
        AND p.processed_at <= ${now}::timestamptz
    ), totals AS (
      SELECT paid.day,
        count(DISTINCT paid.order_id) AS order_count,
        sum(i.quantity) AS sold_quantity,
        sum(i.quantity) FILTER (WHERE i.unit_cost IS NULL) AS unknown_cost_quantity,
        sum(i.line_total) AS revenue,
        sum(i.unit_cost * i.quantity) AS known_cost,
        sum(i.line_total) FILTER (WHERE i.unit_cost IS NULL) AS unknown_cost_revenue
      FROM paid_orders paid
      JOIN order_items i ON i.order_id = paid.order_id
      GROUP BY paid.day
    )
    SELECT to_char(days.day, 'YYYY-MM-DD') AS date,
      COALESCE(t.order_count, 0) AS "orderCount",
      COALESCE(t.sold_quantity, 0) AS "soldQuantity",
      COALESCE(t.unknown_cost_quantity, 0) AS "unknownCostQuantity",
      COALESCE(t.revenue, 0)::text AS revenue,
      COALESCE(t.known_cost, 0)::text AS "knownCost",
      COALESCE(t.unknown_cost_revenue, 0)::text AS "unknownCostRevenue"
    FROM days
    LEFT JOIN totals t ON t.day = days.day
    ORDER BY days.day
  `;

  const total: Totals = {
    revenue: 0n,
    knownCost: 0n,
    unknownCostRevenue: 0n,
    orderCount: 0n,
    soldQuantity: 0n,
    unknownCostQuantity: 0n,
  };
  const dailySales = rows.map(({ date, ...row }) => {
    const day = {
      ...row,
      revenue: cents(row.revenue),
      knownCost: cents(row.knownCost),
      unknownCostRevenue: cents(row.unknownCostRevenue),
    };
    total.revenue += day.revenue;
    total.knownCost += day.knownCost;
    total.unknownCostRevenue += day.unknownCostRevenue;
    total.orderCount += day.orderCount;
    total.soldQuantity += day.soldQuantity;
    total.unknownCostQuantity += day.unknownCostQuantity;
    return { date, ...metrics(day) };
  });

  return {
    currency: 'TRY' as const,
    timeZone,
    period: { days, from: rows[0].date, to: rows[rows.length - 1].date },
    summary: metrics(total),
    dailySales,
  };
}
