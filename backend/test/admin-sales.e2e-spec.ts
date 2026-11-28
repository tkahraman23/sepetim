import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { configureApplication } from '../src/configure-app.js';
import { PrismaService } from '../src/prisma/prisma.service.js';

const endpoint = '/admin/reports/sales';
const now = '2026-11-10T21:15:00.000Z'; // 11 November, 00:15 in Istanbul.
const zero = {
  revenue: '0.00',
  knownCost: '0.00',
  knownGrossProfit: '0.00',
  unknownCostRevenue: '0.00',
  orderCount: 0,
  soldQuantity: 0,
  unknownCostQuantity: 0,
};

type Metrics = typeof zero;
type SalesReport = {
  currency: 'TRY';
  timeZone: 'Europe/Istanbul';
  period: { days: number; from: string; to: string };
  summary: Metrics;
  dailySales: (Metrics & { date: string })[];
};
type Line = {
  quantity: number;
  unitPrice: string;
  unitCost: string | null;
  lineTotal: string;
};
const tenLira: Line = {
  quantity: 1,
  unitPrice: '10.00',
  unitCost: '3.00',
  lineTotal: '10.00',
};

function report(response: { body: unknown }): SalesReport {
  return response.body as SalesReport;
}

describe('Admin sales and historical costs (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let adminCookie: string;
  let customerCookie: string;
  let customerId: number;
  let productIds: number[];

  async function cleanTestData() {
    await prisma.order.deleteMany();
    await prisma.stockReceipt.deleteMany();
    await prisma.user.deleteMany();
    await prisma.product.deleteMany();
    await prisma.category.deleteMany();
  }

  async function session(role: 'ADMIN' | 'CUSTOMER') {
    const user = await prisma.user.create({
      data: {
        name: `Satış raporu ${role}`,
        email: `${role.toLowerCase()}@sales-report-test.invalid`,
        passwordHash: 'unused-password-hash-session-fixture',
        role,
      },
    });
    const token = randomBytes(32).toString('base64url');
    await prisma.authSession.create({
      data: {
        userId: user.id,
        tokenHash: createHash('sha256').update(token).digest('hex'),
        expiresAt: new Date(Date.now() + 5 * 60_000),
      },
    });
    return { id: user.id, cookie: `sepetim_session=${token}` };
  }

  async function sale({
    processedAt = now,
    status = 'PAID',
    outcome = 'APPROVED',
    method = 'IYZICO_SANDBOX',
    total = '10.00',
    lines = [tenLira],
  }: {
    processedAt?: string;
    status?: 'PAID' | 'PENDING_PAYMENT';
    outcome?: 'APPROVED' | 'DECLINED' | null;
    method?: 'IYZICO_SANDBOX' | 'SIMULATION';
    total?: string;
    lines?: Line[];
  } = {}) {
    await prisma.order.create({
      data: {
        userId: customerId,
        idempotencyKey: randomUUID(),
        requestHash: 'a'.repeat(64),
        status,
        currency: 'TRY',
        totalAmount: total,
        deliveryAddress: {},
        createdAt: new Date('2020-01-01T00:00:00.000Z'),
        items: {
          create: lines.map((line, index) => ({
            ...line,
            productId: productIds[index],
            originalProductId: productIds[index],
            name: `Satış anındaki ürün ${index + 1}`,
            slug: `sold-snapshot-${index + 1}`,
          })),
        },
        ...(outcome === null
          ? {}
          : {
              payment: {
                create: {
                  idempotencyKey: randomUUID(),
                  amount: total,
                  currency: 'TRY',
                  outcome,
                  method,
                  providerPaymentId:
                    method === 'IYZICO_SANDBOX'
                      ? `report-test-${randomUUID()}`
                      : null,
                  processedAt: new Date(processedAt),
                },
              },
            }),
      },
    });
  }

  function get(days = '') {
    return request(app.getHttpServer())
      .get(endpoint + days)
      .set('Cookie', adminCookie);
  }

  beforeEach(async () => {
    if (new URL(process.env.DATABASE_URL ?? '').pathname !== '/sepetim_test') {
      throw new Error('Sales report tests may only use sepetim_test.');
    }
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(now));
    const moduleFixture = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication();
    configureApplication(app);
    await app.init();
    prisma = app.get<PrismaService>(PrismaService);
    await cleanTestData();
    adminCookie = (await session('ADMIN')).cookie;
    const customer = await session('CUSTOMER');
    customerId = customer.id;
    customerCookie = customer.cookie;
    const category = await prisma.category.create({
      data: { name: 'Rapor test ürünleri', slug: 'sales-report-test' },
    });
    productIds = [];
    for (const index of [1, 2]) {
      const product = await prisma.product.create({
        data: {
          name: `Güncel ürün ${index}`,
          slug: `sales-report-product-${index}`,
          price: '200.00',
          purchasePrice: '99.99',
          categoryId: category.id,
        },
      });
      productIds.push(product.id);
    }
  });

  it('restricts the report to admins and validates the available date ranges', async () => {
    await request(app.getHttpServer())
      .get(endpoint)
      .expect(401)
      .expect('Cache-Control', 'no-store');
    await request(app.getHttpServer())
      .get(endpoint)
      .set('Cookie', customerCookie)
      .expect(403);
    const empty = report(
      await get().expect(200).expect('Cache-Control', 'no-store'),
    );
    expect(empty).toMatchObject({
      currency: 'TRY',
      timeZone: 'Europe/Istanbul',
      period: { days: 30, from: '2026-10-13', to: '2026-11-11' },
      summary: zero,
    });
    expect(empty.dailySales).toHaveLength(30);
    expect(empty.dailySales[0]).toEqual({ date: '2026-10-13', ...zero });
    expect(empty.dailySales.at(-1)).toEqual({ date: '2026-11-11', ...zero });
    expect(report(await get('?days=90').expect(200)).dailySales).toHaveLength(
      90,
    );
    for (const query of ['?days=8', '?days=07', '?days=7&days=30', '?days=']) {
      await get(query).expect(400);
    }
  });

  it('counts only approved paid orders and calculates gross profit from known historical costs', async () => {
    await sale({
      processedAt: '2026-11-10T20:59:59.999Z',
      total: '32.35',
      lines: [
        {
          quantity: 2,
          unitPrice: '10.10',
          unitCost: '6.05',
          lineTotal: '20.20',
        },
        { quantity: 3, unitPrice: '4.05', unitCost: null, lineTotal: '12.15' },
      ],
    });
    await sale({
      processedAt: '2026-11-10T21:00:00.000Z',
      method: 'SIMULATION',
      total: '6.20',
      lines: [
        { quantity: 1, unitPrice: '5.00', unitCost: '0.00', lineTotal: '5.00' },
        {
          quantity: 1,
          unitPrice: '1.20',
          unitCost: '20.00',
          lineTotal: '1.20',
        },
      ],
    });
    await sale({ outcome: 'DECLINED' });
    await sale({ status: 'PENDING_PAYMENT' });
    await sale({ outcome: null });

    const actual = report(await get('?days=7').expect(200));
    expect(actual.summary).toEqual({
      revenue: '38.55',
      knownCost: '32.10',
      knownGrossProfit: '-5.70',
      unknownCostRevenue: '12.15',
      orderCount: 2,
      soldQuantity: 7,
      unknownCostQuantity: 3,
    });
    expect(actual.dailySales.slice(-2)).toEqual([
      {
        date: '2026-11-10',
        revenue: '32.35',
        knownCost: '12.10',
        knownGrossProfit: '8.10',
        unknownCostRevenue: '12.15',
        orderCount: 1,
        soldQuantity: 5,
        unknownCostQuantity: 3,
      },
      {
        date: '2026-11-11',
        revenue: '6.20',
        knownCost: '20.00',
        knownGrossProfit: '-13.80',
        unknownCostRevenue: '0.00',
        orderCount: 1,
        soldQuantity: 2,
        unknownCostQuantity: 0,
      },
    ]);
  });

  it('uses Istanbul midnight and includes only payments processed through the current instant', async () => {
    await sale({ processedAt: '2026-11-04T20:59:59.999Z' });
    await sale({ processedAt: '2026-11-04T21:00:00.000Z' });
    await sale({ processedAt: now });
    await sale({ processedAt: '2026-11-10T21:15:00.001Z' });

    const actual = report(await get('?days=7').expect(200));
    expect(actual.period).toEqual({
      days: 7,
      from: '2026-11-05',
      to: '2026-11-11',
    });
    expect(
      actual.dailySales.map(({ date, orderCount }) => [date, orderCount]),
    ).toEqual([
      ['2026-11-05', 1],
      ['2026-11-06', 0],
      ['2026-11-07', 0],
      ['2026-11-08', 0],
      ['2026-11-09', 0],
      ['2026-11-10', 0],
      ['2026-11-11', 1],
    ]);
    expect(actual.summary.orderCount).toBe(2);
    expect(report(await get('?days=30').expect(200)).summary.orderCount).toBe(
      3,
    );
  });

  it('keeps exact cents beyond JavaScript safe integer precision', async () => {
    await sale({
      total: '214748364678525163.53',
      lines: [
        {
          quantity: 2_147_483_647,
          unitPrice: '99999999.99',
          unitCost: '0.01',
          lineTotal: '214748364678525163.53',
        },
      ],
    });
    expect(report(await get('?days=7').expect(200)).summary).toEqual({
      ...zero,
      revenue: '214748364678525163.53',
      knownCost: '21474836.47',
      knownGrossProfit: '214748364657050327.06',
      orderCount: 1,
      soldQuantity: 2_147_483_647,
    });
  });

  afterEach(async () => {
    vi.useRealTimers();
    try {
      if (prisma) await cleanTestData();
    } finally {
      await app?.close();
    }
  });
});
