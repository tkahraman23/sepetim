import { createHash, randomBytes } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { configureApplication } from '../src/configure-app.js';
import { PrismaService } from '../src/prisma/prisma.service.js';

const origin = 'http://localhost:5173';

type DemoLine = {
  productName: string;
  quantity: number;
  unitCost: string;
};
type DemoSale = {
  id: string;
  date: string;
  customer: string;
  items: (DemoLine & { unitPrice: string })[];
  total: string;
  cost: string;
  grossProfit: string;
};
type DemoReport = {
  isDemo: true;
  currency: 'TRY';
  period: { from: string; to: string };
  summary: {
    revenue: string;
    cost: string;
    grossProfit: string;
    soldQuantity: number;
    orderCount: number;
  };
  dailySales: {
    date: string;
    revenue: string;
    cost: string;
    grossProfit: string;
    quantity: number;
    orderCount: number;
  }[];
  recentSales: DemoSale[];
  purchases: {
    id: string;
    date: string;
    supplier: string;
    status: 'DELIVERED' | 'PENDING';
    items: DemoLine[];
    total: string;
  }[];
};

function cents(value: string): bigint {
  expect(value).toMatch(/^-?\d+(?:\.\d{1,2})?$/u);
  const negative = value.startsWith('-');
  const [whole, fraction = ''] = (negative ? value.slice(1) : value).split('.');
  const amount = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'));
  return negative ? -amount : amount;
}

function sum(values: bigint[]): bigint {
  return values.reduce((total, value) => total + value, 0n);
}

describe('Admin inventory and demo reports (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let adminId: number;
  let adminCookie: string;
  let customerCookie: string;

  async function cleanTestData() {
    await prisma.authSession.deleteMany();
    await prisma.user.deleteMany();
    await prisma.product.deleteMany();
    await prisma.category.deleteMany();
  }

  async function accountSession(role: 'ADMIN' | 'CUSTOMER') {
    const user = await prisma.user.create({
      data: {
        name: `Admin API test ${role}`,
        email: `${role.toLowerCase()}@admin-api-test.invalid`,
        passwordHash: 'unused-password-hash-session-fixture',
        role,
      },
    });
    const token = randomBytes(32).toString('base64url');
    await prisma.authSession.create({
      data: {
        userId: user.id,
        tokenHash: createHash('sha256').update(token).digest('hex'),
        expiresAt: new Date(Date.now() + 60_000),
      },
    });
    return { id: user.id, cookie: `sepetim_session=${token}` };
  }

  async function inventory() {
    const category = await prisma.category.create({
      data: { name: 'Test süt ürünleri', slug: 'admin-test-sut-urunleri' },
    });
    const active = await prisma.product.create({
      data: {
        name: 'Test süt',
        slug: 'admin-test-sut',
        price: '49.90',
        purchasePrice: '31.25',
        stock: 12,
        categoryId: category.id,
      },
    });
    const inactive = await prisma.product.create({
      data: {
        name: 'Test yoğurt',
        slug: 'admin-test-yogurt',
        price: '89.90',
        stock: 0,
        isActive: false,
        categoryId: category.id,
      },
    });
    return { category, active, inactive };
  }

  function updatePrice(productId: number | string, body: unknown) {
    return request(app.getHttpServer())
      .patch(`/admin/products/${productId}/purchase-price`)
      .set('Origin', origin)
      .set('Cookie', adminCookie)
      .set('Content-Type', 'application/json')
      .send(JSON.stringify(body));
  }

  beforeEach(async () => {
    if (new URL(process.env.DATABASE_URL ?? '').pathname !== '/sepetim_test') {
      throw new Error('Admin tests may only use sepetim_test.');
    }
    const moduleFixture = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication();
    configureApplication(app);
    await app.init();
    prisma = app.get<PrismaService>(PrismaService);
    await cleanTestData();
    const admin = await accountSession('ADMIN');
    adminId = admin.id;
    adminCookie = admin.cookie;
    customerCookie = (await accountSession('CUSTOMER')).cookie;
  });

  it('requires authentication and prevents caching on all admin data endpoints', async () => {
    for (const path of ['/admin/products', '/admin/reports/demo']) {
      await request(app.getHttpServer())
        .get(path)
        .expect(401)
        .expect('Cache-Control', 'no-store');
    }
    await request(app.getHttpServer())
      .patch('/admin/products/1/purchase-price')
      .set('Origin', origin)
      .send({ purchasePrice: '12.50' })
      .expect(401)
      .expect('Cache-Control', 'no-store');
  });

  it('rejects customer access to inventory, purchase price updates, and demo reports', async () => {
    const { active } = await inventory();
    for (const path of ['/admin/products', '/admin/reports/demo']) {
      await request(app.getHttpServer())
        .get(path)
        .set('Cookie', customerCookie)
        .expect(403)
        .expect('Cache-Control', 'no-store');
    }
    await request(app.getHttpServer())
      .patch(`/admin/products/${active.id}/purchase-price`)
      .set('Origin', origin)
      .set('Cookie', customerCookie)
      .send({ purchasePrice: '12.50' })
      .expect(403);
    expect(
      (
        await prisma.product.findUniqueOrThrow({ where: { id: active.id } })
      ).purchasePrice?.toString(),
    ).toBe('31.25');
  });

  it('returns an empty inventory when no products exist', async () => {
    await request(app.getHttpServer())
      .get('/admin/products')
      .set('Cookie', adminCookie)
      .expect(200)
      .expect('Cache-Control', 'no-store')
      .expect([]);
  });

  it('lists exact stock, purchase prices, and inactive products in id order', async () => {
    const { category, active, inactive } = await inventory();
    await request(app.getHttpServer())
      .get('/admin/products')
      .set('Cookie', adminCookie)
      .expect(200)
      .expect([
        {
          id: active.id,
          name: active.name,
          slug: active.slug,
          description: null,
          imageUrl: null,
          price: '49.9',
          purchasePrice: '31.25',
          stock: 12,
          isActive: true,
          category: {
            id: category.id,
            name: category.name,
            slug: category.slug,
          },
        },
        {
          id: inactive.id,
          name: inactive.name,
          slug: inactive.slug,
          description: null,
          imageUrl: null,
          price: '89.9',
          purchasePrice: null,
          stock: 0,
          isActive: false,
          category: {
            id: category.id,
            name: category.name,
            slug: category.slug,
          },
        },
      ]);
  });

  it('updates and clears the purchase price without changing the sale price or stock', async () => {
    const { active } = await inventory();
    for (const value of ['18.25', '0', '99999999.99', null]) {
      const response = await updatePrice(active.id, { purchasePrice: value })
        .expect(200)
        .expect('Cache-Control', 'no-store');
      expect(response.body.purchasePrice).toBe(value);
      expect(response.body.price).toBe('49.9');
      expect(response.body.stock).toBe(12);
      const saved = await prisma.product.findUniqueOrThrow({
        where: { id: active.id },
      });
      expect(saved.purchasePrice?.toString() ?? null).toBe(value);
      expect(saved.price.toString()).toBe('49.9');
      expect(saved.stock).toBe(12);
    }
  });

  it('rejects invalid price values and unknown properties without changing inventory', async () => {
    const { active } = await inventory();
    const invalidBodies: unknown[] = [
      {},
      null,
      [],
      { purchasePrice: 12.5 },
      { purchasePrice: -1 },
      { purchasePrice: '-1.00' },
      { purchasePrice: '1e2' },
      { purchasePrice: '12,50' },
      { purchasePrice: '1.234' },
      { purchasePrice: '100000000' },
      { purchasePrice: '' },
      { purchasePrice: ' 12.50 ' },
      { purchasePrice: true },
      { purchasePrice: '12.50', stock: 999 },
    ];
    for (const body of invalidBodies) {
      await updatePrice(active.id, body).expect(400);
    }
    const saved = await prisma.product.findUniqueOrThrow({
      where: { id: active.id },
    });
    expect(saved.purchasePrice?.toString()).toBe('31.25');
    expect(saved.stock).toBe(12);
  });

  it('prevents negative purchase prices at the database level', async () => {
    const { active } = await inventory();
    await expect(
      prisma.product.update({
        where: { id: active.id },
        data: { purchasePrice: '-0.01' },
      }),
    ).rejects.toThrow();
    const saved = await prisma.product.findUniqueOrThrow({
      where: { id: active.id },
    });
    expect(saved.purchasePrice?.toString()).toBe('31.25');
    expect(saved.stock).toBe(12);
  });

  it('rejects invalid product ids and returns 404 for a missing product', async () => {
    for (const id of ['0', '-1', 'abc', '2147483648', '1.5']) {
      await updatePrice(id, { purchasePrice: '12.50' }).expect(400);
    }
    await updatePrice(2_147_483_647, { purchasePrice: '12.50' }).expect(404);
  });

  it('blocks cross-site changes even with an authenticated admin session', async () => {
    const { active } = await inventory();
    await request(app.getHttpServer())
      .patch(`/admin/products/${active.id}/purchase-price`)
      .set('Origin', 'https://evil.example')
      .set('Sec-Fetch-Site', 'cross-site')
      .set('Cookie', adminCookie)
      .send({ purchasePrice: '1.00' })
      .expect(403);
    expect(
      (
        await prisma.product.findUniqueOrThrow({ where: { id: active.id } })
      ).purchasePrice?.toString(),
    ).toBe('31.25');
  });

  it('keeps purchase prices out of public product listing and details', async () => {
    const { active } = await inventory();
    const listing = await request(app.getHttpServer())
      .get('/products')
      .expect(200);
    expect(listing.body).toHaveLength(1);
    expect(listing.body[0]).not.toHaveProperty('purchasePrice');
    const details = await request(app.getHttpServer())
      .get(`/products/${active.slug}`)
      .expect(200);
    expect(details.body).not.toHaveProperty('purchasePrice');
    expect(details.body.price).toBe('49.9');
    expect(details.body.stock).toBe(12);
  });

  it('rechecks the database role before returning or changing admin data', async () => {
    const { active } = await inventory();
    await prisma.user.update({
      where: { id: adminId },
      data: { role: 'CUSTOMER' },
    });
    for (const path of ['/admin/products', '/admin/reports/demo']) {
      await request(app.getHttpServer())
        .get(path)
        .set('Cookie', adminCookie)
        .expect(403);
    }
    await updatePrice(active.id, { purchasePrice: '12.50' }).expect(403);
  });

  it('rejects expired sessions before returning admin costs', async () => {
    await prisma.authSession.updateMany({
      where: { userId: adminId },
      data: { expiresAt: new Date(Date.now() - 1_000) },
    });
    await request(app.getHttpServer())
      .get('/admin/products')
      .set('Cookie', adminCookie)
      .expect(401);
  });

  it('returns clearly marked demo sales and purchases with consistent monetary totals', async () => {
    const response = await request(app.getHttpServer())
      .get('/admin/reports/demo')
      .set('Cookie', adminCookie)
      .expect(200)
      .expect('Cache-Control', 'no-store');
    const report = response.body as DemoReport;
    expect(report.isDemo).toBe(true);
    expect(report.currency).toBe('TRY');
    expect(report.dailySales).toHaveLength(7);
    expect(report.dailySales[0].date).toBe(report.period.from);
    expect(report.dailySales[6].date).toBe(report.period.to);
    expect(report.dailySales.some((day) => cents(day.grossProfit) < 0n)).toBe(
      true,
    );
    for (const day of report.dailySales) {
      expect(cents(day.grossProfit)).toBe(cents(day.revenue) - cents(day.cost));
      const sales = report.recentSales.filter(
        (sale) => sale.date.slice(0, 10) === day.date,
      );
      expect(sales.length).toBe(day.orderCount);
      expect(sum(sales.map((sale) => cents(sale.total)))).toBe(
        cents(day.revenue),
      );
      expect(sum(sales.map((sale) => cents(sale.cost)))).toBe(cents(day.cost));
      expect(
        sales
          .flatMap((sale) => sale.items)
          .reduce((quantity, item) => quantity + item.quantity, 0),
      ).toBe(day.quantity);
    }
    expect(cents(report.summary.revenue)).toBe(
      sum(report.dailySales.map((day) => cents(day.revenue))),
    );
    expect(cents(report.summary.cost)).toBe(
      sum(report.dailySales.map((day) => cents(day.cost))),
    );
    expect(cents(report.summary.grossProfit)).toBe(
      cents(report.summary.revenue) - cents(report.summary.cost),
    );
    expect(report.summary.orderCount).toBe(report.recentSales.length);
    expect(report.summary.soldQuantity).toBe(
      report.dailySales.reduce((quantity, day) => quantity + day.quantity, 0),
    );
    for (const sale of report.recentSales) {
      expect(sale.id).toMatch(/^DEMO/u);
      expect(cents(sale.total)).toBe(
        sum(
          sale.items.map(
            (item) => cents(item.unitPrice) * BigInt(item.quantity),
          ),
        ),
      );
      expect(cents(sale.cost)).toBe(
        sum(
          sale.items.map(
            (item) => cents(item.unitCost) * BigInt(item.quantity),
          ),
        ),
      );
      expect(cents(sale.grossProfit)).toBe(
        cents(sale.total) - cents(sale.cost),
      );
    }
    expect(report.purchases.length).toBeGreaterThan(0);
    for (const purchase of report.purchases) {
      expect(purchase.id).toMatch(/^DEMO/u);
      expect(['DELIVERED', 'PENDING']).toContain(purchase.status);
      expect(cents(purchase.total)).toBe(
        sum(
          purchase.items.map(
            (item) => cents(item.unitCost) * BigInt(item.quantity),
          ),
        ),
      );
    }
  });

  it('does not create orders or change real inventory when demo reports are read', async () => {
    await inventory();
    const before = await prisma.product.findMany({ orderBy: { id: 'asc' } });
    const usersBefore = await prisma.user.count();
    for (let count = 0; count < 2; count += 1) {
      await request(app.getHttpServer())
        .get('/admin/reports/demo')
        .set('Cookie', adminCookie)
        .expect(200);
    }
    expect(await prisma.product.findMany({ orderBy: { id: 'asc' } })).toEqual(
      before,
    );
    expect(await prisma.user.count()).toBe(usersBefore);
  });

  afterEach(async () => {
    try {
      if (prisma) await cleanTestData();
    } finally {
      await app?.close();
    }
  });
});
