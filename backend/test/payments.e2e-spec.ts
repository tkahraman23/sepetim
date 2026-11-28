import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { configureApplication } from '../src/configure-app.js';
import { PrismaService } from '../src/prisma/prisma.service.js';

const origin = 'http://localhost:5173';
const uuidV4 =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const shipping = {
  title: 'Ev',
  recipientName: 'Ödeme Test Kullanıcısı',
  phone: '+905321234567',
  city: 'İstanbul',
  district: 'Kadıköy',
  neighborhood: 'Caferağa',
  addressLine: 'Ödeme Test Sokak No: 12 Daire: 3',
  postalCode: '34710',
};

type PaymentSummary = {
  id: string;
  status: 'SUCCEEDED' | 'FAILED';
  method: 'SIMULATION';
  amount: string;
  currency: 'TRY';
  processedAt: string;
};
type OrderDto = {
  id: string;
  status: 'PENDING_PAYMENT' | 'PAID' | 'PAYMENT_FAILED' | 'CANCELLED';
  currency: 'TRY';
  totalAmount: string;
  createdAt: string;
  deliveryAddress: typeof shipping & { id: number };
  items: {
    productId: number;
    name: string;
    slug: string;
    quantity: number;
    unitPrice: string;
    lineTotal: string;
  }[];
  payment: PaymentSummary | null;
  delivery: null;
};

function orderDto(response: { body: unknown }): OrderDto {
  return response.body as OrderDto;
}

describe('Payment simulation and stock release (e2e)', () => {
  const previousSimulation = process.env.ENABLE_PAYMENT_SIMULATION;
  beforeAll(() => {
    process.env.ENABLE_PAYMENT_SIMULATION = 'true';
  });
  afterAll(() => {
    if (previousSimulation === undefined)
      delete process.env.ENABLE_PAYMENT_SIMULATION;
    else process.env.ENABLE_PAYMENT_SIMULATION = previousSimulation;
  });
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let userId: number;
  let otherUserId: number;
  let cookie: string;
  let otherCookie: string;
  let adminCookie: string;
  let addressId: number;
  let otherAddressId: number;
  let milkId: number;
  let yogurtId: number;

  async function cleanTestData() {
    // Order deletion cascades to its payment and item records before owner deletion.
    await prisma.order.deleteMany();
    await prisma.address.deleteMany();
    await prisma.authSession.deleteMany();
    await prisma.user.deleteMany();
    await prisma.product.deleteMany();
    await prisma.category.deleteMany();
  }

  async function session(
    label: string,
    role: 'CUSTOMER' | 'ADMIN' = 'CUSTOMER',
  ) {
    const user = await prisma.user.create({
      data: {
        name: `Ödeme testi ${label}`,
        email: `${label}@payments-api-test.invalid`,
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

  async function createOrder(
    items = [
      { productId: milkId, quantity: 2 },
      { productId: yogurtId, quantity: 1 },
    ],
    accountCookie = cookie,
    destination = addressId,
  ) {
    return orderDto(
      await request(app.getHttpServer())
        .post('/orders')
        .set('Origin', origin)
        .set('Cookie', accountCookie)
        .set('Idempotency-Key', randomUUID())
        .send({ addressId: destination, items })
        .expect(201),
    );
  }

  function pay(
    orderId: string,
    payload: unknown = { outcome: 'APPROVED' },
    key: string | null = randomUUID(),
    accountCookie = cookie,
  ) {
    const pending = request(app.getHttpServer())
      .post(`/orders/${orderId}/payment-simulation`)
      .set('Origin', origin)
      .set('Cookie', accountCookie)
      .set('Content-Type', 'application/json');
    if (key !== null) pending.set('Idempotency-Key', key);
    return pending.send(JSON.stringify(payload));
  }

  async function stock(id: number) {
    return (await prisma.product.findUniqueOrThrow({ where: { id } })).stock;
  }

  beforeEach(async () => {
    if (new URL(process.env.DATABASE_URL ?? '').pathname !== '/sepetim_test') {
      throw new Error('Payment tests may only use sepetim_test.');
    }
    const moduleFixture = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication();
    configureApplication(app);
    await app.init();
    prisma = app.get<PrismaService>(PrismaService);
    await cleanTestData();
    const first = await session('customer-a');
    userId = first.id;
    cookie = first.cookie;
    const second = await session('customer-b');
    otherUserId = second.id;
    otherCookie = second.cookie;
    adminCookie = (await session('admin', 'ADMIN')).cookie;
    addressId = (
      await prisma.address.create({
        data: { ...shipping, userId, isSelected: true },
      })
    ).id;
    otherAddressId = (
      await prisma.address.create({
        data: { ...shipping, userId: otherUserId, isSelected: true },
      })
    ).id;
    const category = await prisma.category.create({
      data: { name: 'Ödeme test ürünleri', slug: 'payment-test-category' },
    });
    milkId = (
      await prisma.product.create({
        data: {
          name: 'Test Süt',
          slug: 'payment-test-milk',
          price: '49.90',
          purchasePrice: '31.25',
          stock: 5,
          categoryId: category.id,
        },
      })
    ).id;
    yogurtId = (
      await prisma.product.create({
        data: {
          name: 'Test Yoğurt',
          slug: 'payment-test-yogurt',
          price: '89.90',
          purchasePrice: '66.00',
          stock: 3,
          categoryId: category.id,
        },
      })
    ).id;
  });

  it('requires authentication and rejects admin accounts without changing the pending order', async () => {
    const order = await createOrder();
    await request(app.getHttpServer())
      .post(`/orders/${order.id}/payment-simulation`)
      .set('Origin', origin)
      .set('Idempotency-Key', randomUUID())
      .send({ outcome: 'APPROVED' })
      .expect(401)
      .expect('Cache-Control', 'no-store');
    await pay(
      order.id,
      { outcome: 'APPROVED' },
      randomUUID(),
      adminCookie,
    ).expect(403);
    expect(await prisma.payment.count()).toBe(0);
    expect(
      (await prisma.order.findUniqueOrThrow({ where: { id: order.id } }))
        .status,
    ).toBe('PENDING_PAYMENT');
    expect(await stock(milkId)).toBe(3);
    expect(await stock(yogurtId)).toBe(2);
  });

  it('returns the same 404 for another customer order and an unknown UUID', async () => {
    const other = await createOrder(
      [{ productId: milkId, quantity: 1 }],
      otherCookie,
      otherAddressId,
    );
    const foreign = await pay(other.id)
      .expect(404)
      .expect('Cache-Control', 'no-store');
    const missing = await pay(randomUUID()).expect(404);
    expect(foreign.body).toEqual(missing.body);
    expect(await prisma.payment.count()).toBe(0);
    expect(await stock(milkId)).toBe(4);
  });

  it('shows no payment for a newly created pending order', async () => {
    const order = await createOrder();
    expect(order.payment).toBeNull();
    expect(order.delivery).toBeNull();
    expect(order.status).toBe('PENDING_PAYMENT');
    await request(app.getHttpServer())
      .get(`/orders/${order.id}`)
      .set('Cookie', cookie)
      .expect(200)
      .expect(order);
  });

  it('approves a simulated payment with the server order amount and does not deduct stock twice', async () => {
    const order = await createOrder();
    const paid = orderDto(
      await pay(order.id).expect(200).expect('Cache-Control', 'no-store'),
    );
    expect(paid).toEqual({
      ...order,
      status: 'PAID',
      delivery: null,
      payment: {
        id: expect.stringMatching(uuidV4),
        status: 'SUCCEEDED',
        method: 'SIMULATION',
        amount: '189.70',
        currency: 'TRY',
        processedAt: expect.any(String),
      },
    });
    expect(new Date(paid.payment!.processedAt).toISOString()).toBe(
      paid.payment!.processedAt,
    );
    expect(await stock(milkId)).toBe(3);
    expect(await stock(yogurtId)).toBe(2);
    expect(await prisma.payment.count()).toBe(1);
    const saved = await prisma.payment.findUniqueOrThrow({
      where: { orderId: order.id },
    });
    expect(saved.outcome).toBe('APPROVED');
    expect(saved.amount.toFixed(2)).toBe('189.70');
    expect(saved.currency).toBe('TRY');
  });

  it('keeps the order amount and snapshots when catalog prices or delivery addresses later change', async () => {
    const order = await createOrder();
    await prisma.product.update({
      where: { id: milkId },
      data: { price: '199.99', name: 'Değişmiş ürün' },
    });
    await prisma.address.update({
      where: { id: addressId },
      data: { addressLine: 'Başka Adres No: 100 Daire: 2' },
    });
    const paid = orderDto(await pay(order.id).expect(200));
    expect(paid.totalAmount).toBe('189.70');
    expect(paid.payment?.amount).toBe('189.70');
    expect(paid.items).toEqual(order.items);
    expect(paid.deliveryAddress).toEqual(order.deliveryAddress);
  });

  it('returns the same public payment summary from owner order details and history', async () => {
    const order = await createOrder();
    const paid = orderDto(await pay(order.id).expect(200));
    await request(app.getHttpServer())
      .get(`/orders/${order.id}`)
      .set('Cookie', cookie)
      .expect(200)
      .expect('Cache-Control', 'no-store')
      .expect(paid);
    await request(app.getHttpServer())
      .get('/orders')
      .set('Cookie', cookie)
      .expect(200)
      .expect('Cache-Control', 'no-store')
      .expect([paid]);
    expect(Object.keys(paid.payment!).sort()).toEqual([
      'amount',
      'currency',
      'id',
      'method',
      'processedAt',
      'status',
    ]);
    expect(paid).not.toHaveProperty('idempotencyKey');
    expect(paid).not.toHaveProperty('requestHash');
  });

  it('declines a payment and restores each originally reserved stock quantity once', async () => {
    const order = await createOrder();
    const key = randomUUID();
    const failed = orderDto(
      await pay(order.id, { outcome: 'DECLINED' }, key).expect(200),
    );
    expect(failed).toEqual({
      ...order,
      status: 'PAYMENT_FAILED',
      delivery: null,
      payment: {
        id: expect.stringMatching(uuidV4),
        status: 'FAILED',
        method: 'SIMULATION',
        amount: '189.70',
        currency: 'TRY',
        processedAt: expect.any(String),
      },
    });
    expect(await stock(milkId)).toBe(5);
    expect(await stock(yogurtId)).toBe(3);
    await pay(order.id, { outcome: 'DECLINED' }, key)
      .expect(200)
      .expect(failed);
    expect(await stock(milkId)).toBe(5);
    expect(await stock(yogurtId)).toBe(3);
    expect(await prisma.payment.count()).toBe(1);
    expect(
      (await prisma.payment.findUniqueOrThrow({ where: { orderId: order.id } }))
        .outcome,
    ).toBe('DECLINED');
  });

  it('replays the exact successful payment using the same key regardless of UUID casing', async () => {
    const order = await createOrder();
    const key = randomUUID();
    const paid = orderDto(
      await pay(order.id, { outcome: 'APPROVED' }, key).expect(200),
    );
    await pay(order.id, { outcome: 'APPROVED' }, key.toUpperCase())
      .expect(200)
      .expect(paid);
    expect(await prisma.payment.count()).toBe(1);
    expect(await stock(milkId)).toBe(3);
  });

  it('rejects changes to paid orders with another key or a different outcome', async () => {
    const order = await createOrder();
    const key = randomUUID();
    const paid = orderDto(
      await pay(order.id, { outcome: 'APPROVED' }, key).expect(200),
    );
    await pay(order.id, { outcome: 'DECLINED' }, key).expect(409);
    await pay(order.id, { outcome: 'APPROVED' }, randomUUID()).expect(409);
    await pay(order.id, { outcome: 'DECLINED' }, randomUUID()).expect(409);
    await request(app.getHttpServer())
      .get(`/orders/${order.id}`)
      .set('Cookie', cookie)
      .expect(200)
      .expect(paid);
    expect(await prisma.payment.count()).toBe(1);
    expect(await stock(milkId)).toBe(3);
  });

  it('does not retry failed orders under a new key or turn their released reservation into a payment', async () => {
    const order = await createOrder();
    const key = randomUUID();
    const failed = orderDto(
      await pay(order.id, { outcome: 'DECLINED' }, key).expect(200),
    );
    await pay(order.id, { outcome: 'APPROVED' }, key).expect(409);
    await pay(order.id, { outcome: 'APPROVED' }, randomUUID()).expect(409);
    await pay(order.id, { outcome: 'DECLINED' }, randomUUID()).expect(409);
    await request(app.getHttpServer())
      .get(`/orders/${order.id}`)
      .set('Cookie', cookie)
      .expect(200)
      .expect(failed);
    expect(await prisma.payment.count()).toBe(1);
    expect(await stock(milkId)).toBe(5);
    expect(await stock(yogurtId)).toBe(3);
  });

  it('allows the same payment idempotency key for distinct orders', async () => {
    const first = await createOrder([{ productId: milkId, quantity: 1 }]);
    const second = await createOrder([{ productId: milkId, quantity: 1 }]);
    const key = randomUUID();
    const firstPaid = orderDto(
      await pay(first.id, { outcome: 'APPROVED' }, key).expect(200),
    );
    const secondPaid = orderDto(
      await pay(second.id, { outcome: 'APPROVED' }, key).expect(200),
    );
    expect(firstPaid.payment?.id).not.toBe(secondPaid.payment?.id);
    expect(await prisma.payment.count()).toBe(2);
    expect(await stock(milkId)).toBe(3);
  });

  it('rejects missing or invalid UUID v4 payment keys without releasing reservations', async () => {
    const order = await createOrder();
    for (const key of [
      null,
      '',
      'invalid',
      '00000000-0000-1000-8000-000000000000',
      `${randomUUID()}extra`,
    ]) {
      await pay(order.id, { outcome: 'DECLINED' }, key).expect(400);
    }
    expect(await prisma.payment.count()).toBe(0);
    expect(
      (await prisma.order.findUniqueOrThrow({ where: { id: order.id } }))
        .status,
    ).toBe('PENDING_PAYMENT');
    expect(await stock(milkId)).toBe(3);
  });

  it('rejects malformed order ids', async () => {
    for (const id of [
      '1',
      'invalid',
      '00000000-0000-0000-0000-000000000000',
      `${randomUUID()}extra`,
    ]) {
      await pay(id).expect(400);
    }
    expect(await prisma.payment.count()).toBe(0);
  });

  it('accepts only an explicit simulation outcome and refuses client amounts, ownership, or card fields', async () => {
    const order = await createOrder();
    const invalid: unknown[] = [
      {},
      null,
      [],
      { outcome: null },
      { outcome: true },
      { outcome: 'approved' },
      { outcome: 'SUCCEEDED' },
      { outcome: 'DECLINED ' },
      { outcome: 'APPROVED', amount: '0.01' },
      { outcome: 'APPROVED', currency: 'USD' },
      { outcome: 'APPROVED', userId: otherUserId },
      { outcome: 'APPROVED', orderId: randomUUID() },
      { outcome: 'APPROVED', method: 'CARD' },
      { outcome: 'APPROVED', cardNumber: '4111111111111111' },
      { outcome: 'APPROVED', cvv: '123' },
    ];
    for (const payload of invalid) await pay(order.id, payload).expect(400);
    expect(await prisma.payment.count()).toBe(0);
    expect(
      (await prisma.order.findUniqueOrThrow({ where: { id: order.id } }))
        .status,
    ).toBe('PENDING_PAYMENT');
    expect(await stock(milkId)).toBe(3);
    expect(await stock(yogurtId)).toBe(2);
  });

  it('blocks cross-site simulation requests even with an authenticated owner session', async () => {
    const order = await createOrder();
    await request(app.getHttpServer())
      .post(`/orders/${order.id}/payment-simulation`)
      .set('Cookie', cookie)
      .set('Origin', 'https://evil.example')
      .set('Sec-Fetch-Site', 'cross-site')
      .set('Idempotency-Key', randomUUID())
      .send({ outcome: 'DECLINED' })
      .expect(403);
    expect(await prisma.payment.count()).toBe(0);
    expect(await stock(milkId)).toBe(3);
    expect(await stock(yogurtId)).toBe(2);
  });

  it('rechecks the current role and active account state before processing a simulation', async () => {
    const order = await createOrder();
    await prisma.user.update({
      where: { id: userId },
      data: { role: 'ADMIN' },
    });
    await pay(order.id).expect(403);
    await prisma.user.update({
      where: { id: userId },
      data: { role: 'CUSTOMER', isActive: false },
    });
    await pay(order.id).expect(401);
    expect(await prisma.payment.count()).toBe(0);
    expect(await stock(milkId)).toBe(3);
  });

  it('processes pending orders created before the payment simulation feature', async () => {
    const order = await createOrder();
    await prisma.order.update({
      where: { id: order.id },
      data: { createdAt: new Date('2020-01-01T12:00:00.000Z') },
    });
    const paid = orderDto(await pay(order.id).expect(200));
    expect(paid.status).toBe('PAID');
    expect(paid.createdAt).toBe('2020-01-01T12:00:00.000Z');
    expect(paid.payment?.amount).toBe(order.totalAmount);
  });

  it('supports exact large payment amounts beyond JavaScript safe integer cents', async () => {
    await prisma.product.update({
      where: { id: milkId },
      data: { price: '99999999.99', stock: 2_147_483_647 },
    });
    const order = await createOrder([
      { productId: milkId, quantity: 2_147_483_647 },
    ]);
    const paid = orderDto(await pay(order.id).expect(200));
    expect(paid.totalAmount).toBe('214748364678525163.53');
    expect(paid.payment?.amount).toBe('214748364678525163.53');
    expect(
      (
        await prisma.payment.findUniqueOrThrow({ where: { orderId: order.id } })
      ).amount.toFixed(2),
    ).toBe('214748364678525163.53');
    expect(await stock(milkId)).toBe(0);
  });

  it('supports an approved zero-amount simulated payment', async () => {
    await prisma.product.update({
      where: { id: milkId },
      data: { price: '0' },
    });
    const order = await createOrder([{ productId: milkId, quantity: 1 }]);
    const paid = orderDto(await pay(order.id).expect(200));
    expect(paid.payment?.amount).toBe('0.00');
    expect(paid.status).toBe('PAID');
    expect(await stock(milkId)).toBe(4);
  });

  it('releases reserved quantities even when products have become inactive', async () => {
    const order = await createOrder();
    await prisma.product.update({
      where: { id: milkId },
      data: { isActive: false },
    });
    const failed = orderDto(
      await pay(order.id, { outcome: 'DECLINED' }).expect(200),
    );
    expect(failed.status).toBe('PAYMENT_FAILED');
    expect(await stock(milkId)).toBe(5);
    expect(await stock(yogurtId)).toBe(3);
    expect(
      (await prisma.product.findUniqueOrThrow({ where: { id: milkId } }))
        .isActive,
    ).toBe(false);
  });

  it('skips deleted products during stock release and preserves their item snapshots', async () => {
    const order = await createOrder();
    await prisma.product.delete({ where: { id: milkId } });
    const failed = orderDto(
      await pay(order.id, { outcome: 'DECLINED' }).expect(200),
    );
    expect(failed.status).toBe('PAYMENT_FAILED');
    expect(failed.items).toEqual(order.items);
    expect(failed.payment?.amount).toBe(order.totalAmount);
    expect(await stock(yogurtId)).toBe(3);
    expect(
      await prisma.product.findUnique({ where: { id: milkId } }),
    ).toBeNull();
    expect(await prisma.payment.count()).toBe(1);
  });

  it('serializes concurrent successful retries into one payment without another stock deduction', async () => {
    const order = await createOrder();
    const key = randomUUID();
    const responses = await Promise.all([
      pay(order.id, { outcome: 'APPROVED' }, key),
      pay(order.id, { outcome: 'APPROVED' }, key),
    ]);
    expect(responses.map((response) => response.status)).toEqual([200, 200]);
    expect(responses[0].body).toEqual(responses[1].body);
    expect(await prisma.payment.count()).toBe(1);
    expect(await stock(milkId)).toBe(3);
    expect(await stock(yogurtId)).toBe(2);
  });

  it('serializes concurrent declined retries and restores reserved stock only once', async () => {
    const order = await createOrder();
    const key = randomUUID();
    const responses = await Promise.all([
      pay(order.id, { outcome: 'DECLINED' }, key),
      pay(order.id, { outcome: 'DECLINED' }, key),
    ]);
    expect(responses.map((response) => response.status)).toEqual([200, 200]);
    expect(responses[0].body).toEqual(responses[1].body);
    expect(await prisma.payment.count()).toBe(1);
    expect(await stock(milkId)).toBe(5);
    expect(await stock(yogurtId)).toBe(3);
  });

  it('settles at most one outcome when approval and decline requests race', async () => {
    const order = await createOrder();
    const key = randomUUID();
    const responses = await Promise.all([
      pay(order.id, { outcome: 'APPROVED' }, key),
      pay(order.id, { outcome: 'DECLINED' }, key),
    ]);
    expect(
      responses
        .map((response) => response.status)
        .sort((left, right) => left - right),
    ).toEqual([200, 409]);
    const terminal = orderDto(
      responses.find((response) => response.status === 200)!,
    );
    expect(['PAID', 'PAYMENT_FAILED']).toContain(terminal.status);
    expect(await prisma.payment.count()).toBe(1);
    expect(await stock(milkId)).toBe(terminal.status === 'PAID' ? 3 : 5);
    expect(await stock(yogurtId)).toBe(terminal.status === 'PAID' ? 2 : 3);
    expect(terminal.payment?.status).toBe(
      terminal.status === 'PAID' ? 'SUCCEEDED' : 'FAILED',
    );
    expect(
      (await prisma.order.findUniqueOrThrow({ where: { id: order.id } }))
        .status,
    ).toBe(terminal.status);
  });

  it('serializes stock release across different customers with overlapping products', async () => {
    const first = await createOrder([
      { productId: milkId, quantity: 1 },
      { productId: yogurtId, quantity: 1 },
    ]);
    const other = await createOrder(
      [
        { productId: yogurtId, quantity: 1 },
        { productId: milkId, quantity: 1 },
      ],
      otherCookie,
      otherAddressId,
    );
    const responses = await Promise.all([
      pay(first.id, { outcome: 'DECLINED' }),
      pay(other.id, { outcome: 'DECLINED' }, randomUUID(), otherCookie),
    ]);
    expect(responses.map((response) => response.status)).toEqual([200, 200]);
    expect(await prisma.payment.count()).toBe(2);
    expect(await stock(milkId)).toBe(5);
    expect(await stock(yogurtId)).toBe(3);
  });

  it('rolls back every stock release and the payment on a late overflow, then allows the same key to retry', async () => {
    const order = await createOrder();
    const key = randomUUID();
    await prisma.product.update({
      where: { id: yogurtId },
      data: { stock: 2_147_483_647 },
    });
    await pay(order.id, { outcome: 'DECLINED' }, key).expect(409);
    expect(await stock(milkId)).toBe(3);
    expect(await stock(yogurtId)).toBe(2_147_483_647);
    expect(await prisma.payment.count()).toBe(0);
    expect(
      (await prisma.order.findUniqueOrThrow({ where: { id: order.id } }))
        .status,
    ).toBe('PENDING_PAYMENT');
    await prisma.product.update({
      where: { id: yogurtId },
      data: { stock: 2 },
    });
    const failed = orderDto(
      await pay(order.id, { outcome: 'DECLINED' }, key).expect(200),
    );
    expect(failed.status).toBe('PAYMENT_FAILED');
    expect(await stock(milkId)).toBe(5);
    expect(await stock(yogurtId)).toBe(3);
    expect(await prisma.payment.count()).toBe(1);
    await pay(order.id, { outcome: 'DECLINED' }, key)
      .expect(200)
      .expect(failed);
    expect(await stock(milkId)).toBe(5);
    expect(await stock(yogurtId)).toBe(3);
  });

  it('cascades payment deletion with its order and enforces one payment per order in the database', async () => {
    const order = await createOrder();
    await pay(order.id).expect(200);
    await expect(
      prisma.payment.create({
        data: {
          orderId: order.id,
          idempotencyKey: randomUUID(),
          outcome: 'DECLINED',
          amount: '189.70',
          currency: 'TRY',
        },
      }),
    ).rejects.toThrow();
    expect(await prisma.payment.count()).toBe(1);
    await prisma.order.delete({ where: { id: order.id } });
    expect(await prisma.payment.count()).toBe(0);
    expect(await prisma.orderItem.count()).toBe(0);
  });

  afterEach(async () => {
    try {
      if (prisma) await cleanTestData();
    } finally {
      await app?.close();
    }
  });
});
