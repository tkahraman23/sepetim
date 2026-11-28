import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { BadGatewayException, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { configureApplication } from '../src/configure-app.js';
import { IyzicoClient } from '../src/orders/iyzico.client.js';
import { PrismaService } from '../src/prisma/prisma.service.js';

const origin = 'http://localhost:5173';
const alternateOrigin = 'http://127.0.0.1:5173';
const callbackBase = 'https://public-callback.example';
const environmentKeys = [
  'IYZICO_SANDBOX_API_KEY',
  'IYZICO_SANDBOX_SECRET_KEY',
  'IYZICO_SANDBOX_CALLBACK_BASE_URL',
  'APP_ORIGIN',
  'ENABLE_PAYMENT_SIMULATION',
  'DEMO_DELIVERY_PREPARATION_SECONDS',
  'DEMO_DELIVERY_TRANSIT_SECONDS',
] as const;
const shipping = {
  title: 'Ev',
  recipientName: 'Iyzico Test Kullanıcısı',
  phone: '+905321234567',
  city: 'İstanbul',
  district: 'Kadıköy',
  neighborhood: 'Caferağa',
  addressLine: 'Sandbox Test Sokak No: 12 Daire: 3',
  postalCode: '34710',
};

type OrderDto = {
  id: string;
  status: 'PENDING_PAYMENT' | 'PAID' | 'PAYMENT_FAILED' | 'CANCELLED';
  currency: 'TRY';
  totalAmount: string;
  delivery: null | {
    status: 'PREPARING' | 'OUT_FOR_DELIVERY' | 'DELIVERED';
    startedAt: string;
    outForDeliveryAt: string;
    deliveredAt: string;
  };
  payment: null | {
    id: string;
    status: 'SUCCEEDED' | 'FAILED';
    method: 'SIMULATION' | 'IYZICO_SANDBOX';
    amount: string;
    currency: 'TRY';
    processedAt: string;
  };
};
type CheckoutView = {
  orderId: string;
  status: 'READY' | 'INITIALIZING' | 'UNKNOWN' | 'COMPLETED';
  paymentPageUrl: string | null;
  expiresAt: string | null;
  order: OrderDto;
};

function view(response: { body: unknown }): CheckoutView {
  return response.body as CheckoutView;
}

describe('Iyzico sandbox checkout with a fake provider (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let userId: number;
  let cookie: string;
  let otherCookie: string;
  let adminCookie: string;
  let addressId: number;
  let otherAddressId: number;
  let milkId: number;
  let yogurtId: number;
  let providerOverrides: Record<string, unknown>;
  let savedEnvironment: Map<string, string | undefined>;

  async function initializeResult(payload: Record<string, unknown>) {
    return {
      token: randomUUID(),
      paymentPageUrl: 'https://sandbox-cpp.iyzipay.com/?token=test-checkout',
      tokenExpireTime: 1800,
      conversationId: String(payload.conversationId),
    };
  }

  async function retrieveResult(token: string, conversationId: string) {
    const checkout = await prisma.iyzicoCheckout.findUniqueOrThrow({
      where: { id: conversationId },
      include: { order: true },
    });
    return {
      token,
      conversationId,
      basketId: checkout.orderId,
      paymentId: `sandbox-payment-${checkout.id}`,
      price: checkout.order.totalAmount.toFixed(2),
      paidPrice: checkout.order.totalAmount.toFixed(2),
      currency: 'TRY',
      paymentStatus: 'SUCCESS',
      fraudStatus: 1,
      ...providerOverrides,
    };
  }

  const provider = {
    initialize: vi.fn(initializeResult),
    retrieve: vi.fn(retrieveResult),
    isFullyRefunded: vi.fn<() => Promise<boolean>>(),
  };

  async function cleanTestData() {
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
        name: `Iyzico testi ${label}`,
        email: `${label}@iyzico-api-test.invalid`,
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
    const response = await request(app.getHttpServer())
      .post('/orders')
      .set('Origin', origin)
      .set('Cookie', accountCookie)
      .set('Idempotency-Key', randomUUID())
      .send({ addressId: destination, items })
      .expect(201);
    return response.body as OrderDto;
  }

  function initialize(
    orderId: string,
    key: string | null = randomUUID(),
    payload: unknown = {},
    accountCookie = cookie,
  ) {
    const pending = request(app.getHttpServer())
      .post(`/orders/${orderId}/iyzico-checkout`)
      .set('Origin', origin)
      .set('Cookie', accountCookie)
      .set('Content-Type', 'application/json');
    if (key !== null) pending.set('Idempotency-Key', key);
    return pending.send(JSON.stringify(payload));
  }

  function verify(
    orderId: string,
    payload: unknown = {},
    accountCookie = cookie,
  ) {
    return request(app.getHttpServer())
      .post(`/orders/${orderId}/iyzico-checkout/verify`)
      .set('Origin', origin)
      .set('Cookie', accountCookie)
      .set('Content-Type', 'application/json')
      .send(JSON.stringify(payload));
  }

  function read(orderId: string, accountCookie = cookie) {
    return request(app.getHttpServer())
      .get(`/orders/${orderId}/iyzico-checkout`)
      .set('Cookie', accountCookie);
  }

  function callback(id: string, token: string) {
    return request(app.getHttpServer())
      .post(`/payments/iyzico/callback/${id}`)
      .set('Origin', 'https://sandbox-api.iyzipay.com')
      .set('Sec-Fetch-Site', 'cross-site')
      .type('form')
      .send({ token });
  }

  async function checkout(orderId: string) {
    return prisma.iyzicoCheckout.findUniqueOrThrow({ where: { orderId } });
  }

  async function stock(id: number) {
    return (await prisma.product.findUniqueOrThrow({ where: { id } })).stock;
  }

  async function assertPending(orderId: string) {
    expect(
      (await prisma.order.findUniqueOrThrow({ where: { id: orderId } })).status,
    ).toBe('PENDING_PAYMENT');
    expect(await prisma.payment.count({ where: { orderId } })).toBe(0);
    expect(await stock(milkId)).toBe(3);
    expect(await stock(yogurtId)).toBe(2);
  }

  beforeEach(async () => {
    if (new URL(process.env.DATABASE_URL ?? '').pathname !== '/sepetim_test') {
      throw new Error('Iyzico tests may only use sepetim_test.');
    }
    savedEnvironment = new Map(
      environmentKeys.map((key) => [key, process.env[key]]),
    );
    process.env.IYZICO_SANDBOX_API_KEY = 'sandbox-test-api-key';
    process.env.IYZICO_SANDBOX_SECRET_KEY = 'sandbox-test-secret-key';
    process.env.IYZICO_SANDBOX_CALLBACK_BASE_URL = callbackBase;
    process.env.APP_ORIGIN = origin;
    delete process.env.ENABLE_PAYMENT_SIMULATION;
    delete process.env.DEMO_DELIVERY_PREPARATION_SECONDS;
    delete process.env.DEMO_DELIVERY_TRANSIT_SECONDS;
    providerOverrides = {};
    provider.initialize.mockReset().mockImplementation(initializeResult);
    provider.retrieve.mockReset().mockImplementation(retrieveResult);
    provider.isFullyRefunded.mockReset().mockResolvedValue(false);
    const moduleFixture = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(IyzicoClient)
      .useValue(provider)
      .compile();
    app = moduleFixture.createNestApplication();
    configureApplication(app);
    await app.init();
    prisma = app.get<PrismaService>(PrismaService);
    await cleanTestData();
    const first = await session('customer-a');
    userId = first.id;
    cookie = first.cookie;
    const second = await session('customer-b');
    otherCookie = second.cookie;
    adminCookie = (await session('admin', 'ADMIN')).cookie;
    addressId = (
      await prisma.address.create({
        data: { ...shipping, userId, isSelected: true },
      })
    ).id;
    otherAddressId = (
      await prisma.address.create({
        data: { ...shipping, userId: second.id, isSelected: true },
      })
    ).id;
    const category = await prisma.category.create({
      data: { name: 'Iyzico test ürünleri', slug: 'iyzico-test-category' },
    });
    milkId = (
      await prisma.product.create({
        data: {
          name: 'Test Süt',
          slug: 'iyzico-test-milk',
          price: '49.90',
          stock: 5,
          categoryId: category.id,
        },
      })
    ).id;
    yogurtId = (
      await prisma.product.create({
        data: {
          name: 'Test Yoğurt',
          slug: 'iyzico-test-yogurt',
          price: '89.90',
          stock: 3,
          categoryId: category.id,
        },
      })
    ).id;
  });

  it('exposes only public sandbox configuration and requires a customer session', async () => {
    await request(app.getHttpServer())
      .get('/payments/config')
      .expect(401)
      .expect('Cache-Control', 'no-store');
    await request(app.getHttpServer())
      .get('/payments/config')
      .set('Cookie', adminCookie)
      .expect(403);
    const response = await request(app.getHttpServer())
      .get('/payments/config')
      .set('Cookie', cookie)
      .expect(200)
      .expect('Cache-Control', 'no-store');
    expect(response.body).toEqual({
      provider: 'IYZICO_SANDBOX',
      configured: true,
      message: expect.any(String),
    });
    expect(JSON.stringify(response.body)).not.toContain('sandbox-test-api-key');
    expect(JSON.stringify(response.body)).not.toContain(
      'sandbox-test-secret-key',
    );
    expect(provider.initialize).not.toHaveBeenCalled();
    expect(provider.retrieve).not.toHaveBeenCalled();
  });

  it('reports missing sandbox credentials without creating a provider checkout', async () => {
    const order = await createOrder();
    delete process.env.IYZICO_SANDBOX_SECRET_KEY;
    const response = await request(app.getHttpServer())
      .get('/payments/config')
      .set('Cookie', cookie)
      .expect(200);
    expect(response.body.configured).toBe(false);
    await initialize(order.id).expect(503);
    expect(await prisma.iyzicoCheckout.count()).toBe(0);
    expect(provider.initialize).not.toHaveBeenCalled();
    await assertPending(order.id);
  });

  it('requires authentication and blocks admins from initialize, read, and verify', async () => {
    const order = await createOrder();
    await request(app.getHttpServer())
      .post(`/orders/${order.id}/iyzico-checkout`)
      .set('Origin', origin)
      .set('Idempotency-Key', randomUUID())
      .send({})
      .expect(401)
      .expect('Cache-Control', 'no-store');
    await request(app.getHttpServer())
      .get(`/orders/${order.id}/iyzico-checkout`)
      .expect(401);
    await request(app.getHttpServer())
      .post(`/orders/${order.id}/iyzico-checkout/verify`)
      .set('Origin', origin)
      .send({})
      .expect(401);
    await initialize(order.id, randomUUID(), {}, adminCookie).expect(403);
    await read(order.id, adminCookie).expect(403);
    await verify(order.id, {}, adminCookie).expect(403);
    expect(provider.initialize).not.toHaveBeenCalled();
    await assertPending(order.id);
  });

  it('scopes all customer checkout routes to their order owner', async () => {
    const order = await createOrder();
    const foreign = await initialize(
      order.id,
      randomUUID(),
      {},
      otherCookie,
    ).expect(404);
    const missing = await initialize(
      randomUUID(),
      randomUUID(),
      {},
      otherCookie,
    ).expect(404);
    expect(foreign.body).toEqual(missing.body);
    await read(order.id, otherCookie).expect(404);
    await verify(order.id, {}, otherCookie).expect(404);
    expect(provider.initialize).not.toHaveBeenCalled();
    await assertPending(order.id);
  });

  it('initializes exactly one hosted sandbox checkout with server-owned order bindings', async () => {
    const order = await createOrder();
    const key = randomUUID();
    const initialized = view(
      await initialize(order.id, key)
        .expect(200)
        .expect('Cache-Control', 'no-store'),
    );
    expect(initialized.orderId).toBe(order.id);
    expect(initialized.status).toBe('READY');
    expect(initialized.order).toEqual(order);
    expect(initialized.paymentPageUrl).toBe(
      'https://sandbox-cpp.iyzipay.com/?token=test-checkout',
    );
    expect(initialized.expiresAt).toEqual(expect.any(String));
    expect(new Date(initialized.expiresAt!).getTime()).toBeGreaterThan(
      Date.now(),
    );
    const saved = await checkout(order.id);
    expect(saved.status).toBe('READY');
    expect(saved.idempotencyKey).toBe(key);
    expect(saved.token).toEqual(expect.any(String));
    expect(provider.initialize).toHaveBeenCalledTimes(1);
    const payload = provider.initialize.mock.calls[0][0];
    expect(payload.conversationId).toBe(saved.id);
    expect(payload.basketId).toBe(order.id);
    expect(payload.price).toBe('189.70');
    expect(payload.paidPrice).toBe('189.70');
    expect(payload.currency).toBe('TRY');
    expect(payload.callbackUrl).toBe(
      `${callbackBase}/payments/iyzico/callback/${saved.id}`,
    );
    const serialized = JSON.stringify(initialized);
    expect(serialized).not.toContain('sandbox-test-api-key');
    expect(serialized).not.toContain('sandbox-test-secret-key');
    expect(initialized).not.toHaveProperty('token');
    expect(initialized).not.toHaveProperty('idempotencyKey');
    await assertPending(order.id);
  });

  it('replays an initialized checkout without another provider initialization and rejects another key', async () => {
    const order = await createOrder();
    const key = randomUUID();
    const initialized = view(await initialize(order.id, key).expect(200));
    await initialize(order.id, key.toUpperCase())
      .expect(200)
      .expect(initialized);
    await read(order.id)
      .expect(200)
      .expect('Cache-Control', 'no-store')
      .expect(initialized);
    await initialize(order.id, randomUUID()).expect(409);
    expect(provider.initialize).toHaveBeenCalledTimes(1);
    expect(await prisma.iyzicoCheckout.count()).toBe(1);
  });

  it('allows the same initialization key on distinct customer orders without sharing their provider session', async () => {
    const first = await createOrder([{ productId: milkId, quantity: 1 }]);
    const second = await createOrder(
      [{ productId: milkId, quantity: 1 }],
      otherCookie,
      otherAddressId,
    );
    const key = randomUUID();
    const firstView = view(await initialize(first.id, key).expect(200));
    const secondView = view(
      await initialize(second.id, key, {}, otherCookie).expect(200),
    );
    expect(firstView.orderId).toBe(first.id);
    expect(secondView.orderId).toBe(second.id);
    expect((await checkout(first.id)).id).not.toBe(
      (await checkout(second.id)).id,
    );
    expect(provider.initialize).toHaveBeenCalledTimes(2);
    expect(await prisma.iyzicoCheckout.count()).toBe(2);
    expect(await stock(milkId)).toBe(3);
  });

  it('claims a concurrent initialization once and exposes the first in-progress checkout without a second provider request', async () => {
    const order = await createOrder();
    const key = randomUUID();
    let entered!: () => void;
    let release!: () => void;
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    provider.initialize.mockImplementationOnce(async (payload) => {
      entered();
      await gate;
      return initializeResult(payload);
    });
    const first = initialize(order.id, key).then((response) => response);
    await started;
    try {
      const concurrent = view(await initialize(order.id, key).expect(200));
      expect(concurrent.status).toBe('INITIALIZING');
      expect(concurrent.paymentPageUrl).toBeNull();
      expect(provider.initialize).toHaveBeenCalledTimes(1);
    } finally {
      release();
    }
    expect(view(await first).status).toBe('READY');
    expect(await prisma.iyzicoCheckout.count()).toBe(1);
  });

  it('persists an uncertain provider initialization and never retries initialization automatically', async () => {
    const order = await createOrder();
    const key = randomUUID();
    provider.initialize.mockRejectedValueOnce(
      new Error('provider timeout sandbox-test-secret-key'),
    );
    const uncertain = view(await initialize(order.id, key).expect(200));
    expect(uncertain.status).toBe('UNKNOWN');
    expect(uncertain.paymentPageUrl).toBeNull();
    expect(uncertain.expiresAt).toBeNull();
    await initialize(order.id, key).expect(200).expect(uncertain);
    await read(order.id).expect(200).expect(uncertain);
    await verify(order.id).expect(200).expect(uncertain);
    expect(provider.initialize).toHaveBeenCalledTimes(1);
    expect(provider.retrieve).not.toHaveBeenCalled();
    expect(JSON.stringify(uncertain)).not.toContain('sandbox-test-secret-key');
    await assertPending(order.id);
  });

  it('validates UUID ids, idempotency headers, and empty customer request bodies', async () => {
    const order = await createOrder();
    for (const key of [
      null,
      '',
      'invalid',
      '00000000-0000-1000-8000-000000000000',
    ])
      await initialize(order.id, key).expect(400);
    for (const id of ['1', 'invalid', '00000000-0000-0000-0000-000000000000']) {
      await initialize(id).expect(400);
      await read(id).expect(400);
      await verify(id).expect(400);
    }
    for (const body of [
      null,
      [],
      { amount: '0.01' },
      { token: 'browser-token' },
      { outcome: 'APPROVED' },
      { userId },
    ]) {
      await initialize(order.id, randomUUID(), body).expect(400);
      await verify(order.id, body).expect(400);
    }
    expect(provider.initialize).not.toHaveBeenCalled();
    expect(provider.retrieve).not.toHaveBeenCalled();
    await assertPending(order.id);
  });

  it('keeps CSRF protection on initialization and verification outside the exact provider callback', async () => {
    const order = await createOrder();
    for (const suffix of ['iyzico-checkout', 'iyzico-checkout/verify']) {
      await request(app.getHttpServer())
        .post(`/orders/${order.id}/${suffix}`)
        .set('Cookie', cookie)
        .set('Origin', 'https://evil.example')
        .set('Sec-Fetch-Site', 'cross-site')
        .set('Idempotency-Key', randomUUID())
        .send({})
        .expect(403);
    }
    await request(app.getHttpServer())
      .post(`/payments/iyzico/callback/${randomUUID()}/extra`)
      .set('Origin', 'https://evil.example')
      .set('Sec-Fetch-Site', 'cross-site')
      .type('form')
      .send({ token: 'forged' })
      .expect(403);
    expect(provider.initialize).not.toHaveBeenCalled();
    expect(provider.retrieve).not.toHaveBeenCalled();
    await assertPending(order.id);
  });

  it('verifies a bound successful provider result and records only the public sandbox payment summary', async () => {
    const order = await createOrder();
    await initialize(order.id).expect(200);
    const completed = view(
      await verify(order.id).expect(200).expect('Cache-Control', 'no-store'),
    );
    expect(completed.status).toBe('COMPLETED');
    expect(completed.order.status).toBe('PAID');
    expect(completed.order.totalAmount).toBe('189.70');
    expect(completed.order.payment).toEqual({
      id: expect.any(String),
      status: 'SUCCEEDED',
      method: 'IYZICO_SANDBOX',
      amount: '189.70',
      currency: 'TRY',
      processedAt: expect.any(String),
    });
    expect(await stock(milkId)).toBe(3);
    expect(await stock(yogurtId)).toBe(2);
    const saved = await prisma.payment.findUniqueOrThrow({
      where: { orderId: order.id },
    });
    expect(saved.method).toBe('IYZICO_SANDBOX');
    expect(saved.providerPaymentId).toEqual(expect.any(String));
    expect(provider.retrieve).toHaveBeenCalledTimes(1);
    const stored = await checkout(order.id);
    expect(provider.retrieve).toHaveBeenCalledWith(stored.token, stored.id);
    await request(app.getHttpServer())
      .get(`/orders/${order.id}`)
      .set('Cookie', cookie)
      .expect(200)
      .expect(completed.order);
  });

  it('advances the saved demo delivery schedule for customers and authorized admins', async () => {
    process.env.DEMO_DELIVERY_PREPARATION_SECONDS = '30';
    process.env.DEMO_DELIVERY_TRANSIT_SECONDS = '45';
    const order = await createOrder();
    expect(order.delivery).toBeNull();
    await initialize(order.id).expect(200);
    const paid = view(await verify(order.id).expect(200)).order;
    const startedAt = paid.payment!.processedAt;
    const dispatched = Date.parse(startedAt) + 30_000;
    const delivered = dispatched + 45_000;
    const schedule = {
      startedAt,
      outForDeliveryAt: new Date(dispatched).toISOString(),
      deliveredAt: new Date(delivered).toISOString(),
    };
    expect(paid.delivery).toEqual({ status: 'PREPARING', ...schedule });
    const saved = await prisma.payment.findUniqueOrThrow({
      where: { orderId: order.id },
    });
    expect(saved.demoOutForDeliveryAt?.toISOString()).toBe(
      schedule.outForDeliveryAt,
    );
    expect(saved.demoDeliveredAt?.toISOString()).toBe(schedule.deliveredAt);

    // New settings do not move the milestones of a payment that already exists.
    process.env.DEMO_DELIVERY_PREPARATION_SECONDS = '1';
    process.env.DEMO_DELIVERY_TRANSIT_SECONDS = '1';
    await request(app.getHttpServer()).get('/admin/orders').expect(401);
    await request(app.getHttpServer())
      .get('/admin/orders')
      .set('Cookie', cookie)
      .expect(403);
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(dispatched - 1);
      await request(app.getHttpServer())
        .get(`/orders/${order.id}`)
        .set('Cookie', cookie)
        .expect(200)
        .expect(paid);

      vi.setSystemTime(dispatched);
      await request(app.getHttpServer())
        .get('/admin/orders')
        .set('Cookie', adminCookie)
        .expect(200)
        .expect('Cache-Control', 'no-store')
        .expect([
          {
            ...paid,
            delivery: { status: 'OUT_FOR_DELIVERY', ...schedule },
            customer: { id: userId, name: 'Iyzico testi customer-a' },
          },
        ]);

      vi.setSystemTime(delivered);
      await request(app.getHttpServer())
        .get('/orders')
        .set('Cookie', cookie)
        .expect(200)
        .expect([
          {
            ...paid,
            delivery: { status: 'DELIVERED', ...schedule },
          },
        ]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('uses the original default milestones for old approved payments without a schedule', async () => {
    process.env.DEMO_DELIVERY_PREPARATION_SECONDS = '30';
    process.env.DEMO_DELIVERY_TRANSIT_SECONDS = '45';
    const order = await createOrder();
    await initialize(order.id).expect(200);
    await verify(order.id).expect(200);
    const started = Date.now() - 21 * 60_000;
    await prisma.payment.update({
      where: { orderId: order.id },
      data: {
        processedAt: new Date(started),
        demoOutForDeliveryAt: null,
        demoDeliveredAt: null,
      },
    });
    const response = await request(app.getHttpServer())
      .get(`/orders/${order.id}`)
      .set('Cookie', cookie)
      .expect(200);
    expect((response.body as OrderDto).delivery).toEqual({
      status: 'DELIVERED',
      startedAt: new Date(started).toISOString(),
      outForDeliveryAt: new Date(started + 600_000).toISOString(),
      deliveredAt: new Date(started + 1_200_000).toISOString(),
    });
  });

  it('restores stock only after a verified bound provider failure and only once', async () => {
    const order = await createOrder();
    await initialize(order.id).expect(200);
    providerOverrides = { paymentStatus: 'FAILURE', fraudStatus: -1 };
    const completed = view(await verify(order.id).expect(200));
    expect(completed.status).toBe('COMPLETED');
    expect(completed.order.status).toBe('PAYMENT_FAILED');
    expect(completed.order.payment?.status).toBe('FAILED');
    expect(completed.order.delivery).toBeNull();
    expect(await stock(milkId)).toBe(5);
    expect(await stock(yogurtId)).toBe(3);
    await verify(order.id).expect(200).expect(completed);
    expect(await prisma.payment.count()).toBe(1);
    expect(await stock(milkId)).toBe(5);
    expect(await stock(yogurtId)).toBe(3);
  });

  it('does not release stock or settle while fraud review or payment status is pending', async () => {
    const order = await createOrder();
    await initialize(order.id).expect(200);
    for (const pending of [
      { paymentStatus: 'SUCCESS', fraudStatus: 0 },
      { paymentStatus: 'PENDING', fraudStatus: 1 },
    ]) {
      providerOverrides = pending;
      const response = view(await verify(order.id).expect(200));
      expect(response.status).toBe('READY');
      expect(response.order.status).toBe('PENDING_PAYMENT');
      expect(response.order.payment).toBeNull();
      expect(response.order.delivery).toBeNull();
      await assertPending(order.id);
    }
    providerOverrides = {};
    expect(view(await verify(order.id).expect(200)).order.status).toBe('PAID');
  });

  it('treats a verified fraud rejection as failure rather than a successful charge', async () => {
    const order = await createOrder();
    await initialize(order.id).expect(200);
    providerOverrides = { paymentStatus: 'SUCCESS', fraudStatus: -1 };
    const completed = view(await verify(order.id).expect(200));
    expect(completed.order.status).toBe('PAYMENT_FAILED');
    expect(await stock(milkId)).toBe(5);
    expect(await stock(yogurtId)).toBe(3);
  });

  it('rejects provider token, session, order, currency, or amount mismatches without releasing unpaid stock', async () => {
    const order = await createOrder();
    await initialize(order.id).expect(200);
    for (const mismatch of [
      { token: randomUUID() },
      { conversationId: randomUUID() },
      { basketId: randomUUID() },
      { currency: 'USD' },
      { price: '0.01' },
      { paidPrice: '0.01' },
      { price: '0.01', paymentStatus: 'FAILURE', fraudStatus: -1 },
    ]) {
      providerOverrides = mismatch;
      await verify(order.id).expect(502);
      await assertPending(order.id);
    }
    expect((await checkout(order.id)).status).toBe('READY');
    providerOverrides = {};
    expect(view(await verify(order.id).expect(200)).order.status).toBe('PAID');
  });

  it('keeps reservations pending after retrieval transport errors and allows safe verification retry', async () => {
    const order = await createOrder();
    await initialize(order.id).expect(200);
    provider.retrieve.mockRejectedValueOnce(
      new BadGatewayException('Sandbox yanıtı alınamadı.'),
    );
    const response = await verify(order.id);
    expect(response.status).toBeGreaterThanOrEqual(500);
    expect(response.status).toBeLessThan(600);
    await assertPending(order.id);
    expect((await checkout(order.id)).status).toBe('READY');
    expect(view(await verify(order.id).expect(200)).order.status).toBe('PAID');
  });

  it('accepts only the exact stored callback token before calling the provider', async () => {
    const order = await createOrder();
    await initialize(order.id).expect(200);
    const stored = await checkout(order.id);
    await callback(stored.id, randomUUID()).expect(404);
    await request(app.getHttpServer())
      .post(`/payments/iyzico/callback/${stored.id}`)
      .type('form')
      .send({})
      .expect(400);
    expect(provider.retrieve).not.toHaveBeenCalled();
    await assertPending(order.id);
  });

  it('returns to the configured app after a cookie-less callback when initialization has no Origin', async () => {
    const order = await createOrder();
    await initialize(order.id)
      .unset('Origin')
      .set('Sec-Fetch-Site', 'same-origin')
      .expect(200);
    const stored = await checkout(order.id);
    await callback(stored.id, stored.token!)
      .expect(303)
      .expect('Location', `${origin}/?paymentOrderId=${order.id}`)
      .expect('Cache-Control', 'no-store');
    expect(
      (await prisma.order.findUniqueOrThrow({ where: { id: order.id } }))
        .status,
    ).toBe('PAID');
    expect(await prisma.payment.count()).toBe(1);
    expect(await stock(milkId)).toBe(3);
    expect(await stock(yogurtId)).toBe(2);
  });

  it('returns a cookie-less provider callback to the loopback origin that started checkout', async () => {
    const order = await createOrder();
    await initialize(order.id)
      .set('Origin', alternateOrigin)
      .set('Sec-Fetch-Site', 'same-origin')
      .expect(200);
    const stored = await checkout(order.id);
    expect(stored.returnOrigin).toBe(alternateOrigin);

    await callback(stored.id, stored.token!)
      .expect(303)
      .expect('Location', `${alternateOrigin}/?paymentOrderId=${order.id}`);
    expect(provider.retrieve).toHaveBeenCalledWith(stored.token, stored.id);
    expect(await prisma.payment.count({ where: { orderId: order.id } })).toBe(
      1,
    );
  });

  it('rejects unrelated origins before claiming checkout or contacting the provider', async () => {
    const order = await createOrder();
    for (const untrustedOrigin of [
      'https://untrusted.example',
      'http://localhost:5174',
      'http://127.0.0.1:5173/',
      'null',
    ]) {
      await initialize(order.id)
        .set('Origin', untrustedOrigin)
        .set('Sec-Fetch-Site', 'same-origin')
        .expect(403);
    }
    expect(
      await prisma.iyzicoCheckout.count({ where: { orderId: order.id } }),
    ).toBe(0);
    expect(provider.initialize).not.toHaveBeenCalled();
    await assertPending(order.id);
  });

  it('returns a legacy checkout without a recorded origin to the configured app', async () => {
    const order = await createOrder();
    await initialize(order.id).expect(200);
    const stored = await checkout(order.id);
    await prisma.iyzicoCheckout.update({
      where: { id: stored.id },
      data: { returnOrigin: null },
    });
    await callback(stored.id, stored.token!)
      .expect(303)
      .expect('Location', `${origin}/?paymentOrderId=${order.id}`);
  });

  it('rechecks the saved return origin against current configuration before redirecting', async () => {
    const order = await createOrder();
    await initialize(order.id)
      .set('Origin', alternateOrigin)
      .set('Sec-Fetch-Site', 'same-origin')
      .expect(200);
    const stored = await checkout(order.id);
    expect(stored.returnOrigin).toBe(alternateOrigin);
    const newOrigin = 'https://storefront.example';
    process.env.APP_ORIGIN = newOrigin;

    await callback(stored.id, stored.token!)
      .expect(303)
      .expect('Location', `${newOrigin}/?paymentOrderId=${order.id}`);
  });

  it('returns safely from a valid callback after provider retrieval failure while preserving the pending reservation', async () => {
    const order = await createOrder();
    await initialize(order.id).expect(200);
    const stored = await checkout(order.id);
    provider.retrieve.mockRejectedValueOnce(
      new BadGatewayException('Sandbox yanıtı alınamadı.'),
    );
    await callback(stored.id, stored.token!)
      .expect(303)
      .expect('Location', `${origin}/?paymentOrderId=${order.id}`);
    await assertPending(order.id);
    expect(view(await verify(order.id).expect(200)).order.status).toBe('PAID');
  });

  it('finalizes only once when callback and customer verification race', async () => {
    const order = await createOrder();
    await initialize(order.id).expect(200);
    const stored = await checkout(order.id);
    const [returned, verified] = await Promise.all([
      callback(stored.id, stored.token!),
      verify(order.id),
    ]);
    expect(returned.status).toBe(303);
    expect(verified.status).toBe(200);
    expect(view(verified).order.status).toBe('PAID');
    expect(await prisma.payment.count()).toBe(1);
    expect((await checkout(order.id)).status).toBe('COMPLETED');
    expect(await stock(milkId)).toBe(3);
    expect(await stock(yogurtId)).toBe(2);
  });

  it('rolls back a late stock-release overflow and finalizes safely after stock correction', async () => {
    const order = await createOrder();
    await initialize(order.id).expect(200);
    providerOverrides = { paymentStatus: 'FAILURE', fraudStatus: -1 };
    await prisma.product.update({
      where: { id: yogurtId },
      data: { stock: 2_147_483_647 },
    });
    await verify(order.id).expect(409);
    expect(await stock(milkId)).toBe(3);
    expect(await stock(yogurtId)).toBe(2_147_483_647);
    expect(await prisma.payment.count()).toBe(0);
    expect(
      (await prisma.order.findUniqueOrThrow({ where: { id: order.id } }))
        .status,
    ).toBe('PENDING_PAYMENT');
    expect((await checkout(order.id)).status).toBe('READY');
    await prisma.product.update({
      where: { id: yogurtId },
      data: { stock: 2 },
    });
    const completed = view(await verify(order.id).expect(200));
    expect(completed.order.status).toBe('PAYMENT_FAILED');
    expect(await stock(milkId)).toBe(5);
    expect(await stock(yogurtId)).toBe(3);
    expect(await prisma.payment.count()).toBe(1);
  });

  it('keeps the old simulation route disabled by default', async () => {
    const order = await createOrder();
    await request(app.getHttpServer())
      .post(`/orders/${order.id}/payment-simulation`)
      .set('Origin', origin)
      .set('Cookie', cookie)
      .set('Idempotency-Key', randomUUID())
      .send({ outcome: 'APPROVED' })
      .expect(404);
    await assertPending(order.id);
  });

  it('does not initialize another provider checkout for an order already settled by the optional simulation route', async () => {
    process.env.ENABLE_PAYMENT_SIMULATION = 'true';
    const order = await createOrder();
    await request(app.getHttpServer())
      .post(`/orders/${order.id}/payment-simulation`)
      .set('Origin', origin)
      .set('Cookie', cookie)
      .set('Idempotency-Key', randomUUID())
      .send({ outcome: 'APPROVED' })
      .expect(200);
    await initialize(order.id).expect(409);
    expect(provider.initialize).not.toHaveBeenCalled();
    expect(await prisma.iyzicoCheckout.count()).toBe(0);
    expect(await stock(milkId)).toBe(3);
    expect(await stock(yogurtId)).toBe(2);
  });

  afterEach(async () => {
    try {
      if (prisma) await cleanTestData();
    } finally {
      await app?.close();
      if (savedEnvironment) {
        for (const key of environmentKeys) {
          const previous = savedEnvironment.get(key);
          if (previous === undefined) delete process.env[key];
          else process.env[key] = previous;
        }
      }
    }
  });
  function orderAction(path: string, accountCookie = cookie) {
    return request(app.getHttpServer())
      .post(path)
      .set('Origin', origin)
      .set('Cookie', accountCookie)
      .send({});
  }

  it('cancels an untouched reservation only for its owner and restores stock once', async () => {
    const order = await createOrder();
    const path = '/orders/' + order.id + '/cancel';
    await orderAction(path, otherCookie).expect(404);
    await assertPending(order.id);
    const replies = await Promise.all([
      orderAction(path).expect(200),
      orderAction(path).expect(200),
    ]);
    for (const response of replies)
      expect(response.body).toMatchObject({
        status: 'CANCELLED',
        payment: null,
      });
    expect(await stock(milkId)).toBe(5);
    expect(await stock(yogurtId)).toBe(3);
    expect(provider.retrieve).not.toHaveBeenCalled();
  });

  it('cancels a checkout that never exposed a hosted page', async () => {
    provider.initialize.mockRejectedValueOnce(new BadGatewayException());
    const order = await createOrder();
    expect(view(await initialize(order.id).expect(200)).status).toBe('UNKNOWN');
    const response = await orderAction(
      '/orders/' + order.id + '/cancel',
    ).expect(200);
    expect(response.body).toMatchObject({ status: 'CANCELLED', payment: null });
    expect(await stock(milkId)).toBe(5);
    expect(await stock(yogurtId)).toBe(3);
    expect(provider.retrieve).not.toHaveBeenCalled();
    await initialize(order.id).expect(409);
  });

  it('holds expired checkout stock on ambiguity and finds a later approved payment', async () => {
    const order = await createOrder();
    await initialize(order.id).expect(200);
    await prisma.iyzicoCheckout.update({
      where: { orderId: order.id },
      data: { expiresAt: new Date(Date.now() - 60_000) },
    });
    provider.retrieve.mockRejectedValueOnce(new BadGatewayException());
    await orderAction('/orders/' + order.id + '/cancel').expect(409);
    await assertPending(order.id);

    const reconcile = '/admin/orders/' + order.id + '/reconcile';
    await orderAction(reconcile).expect(403);
    const resolved = await orderAction(reconcile, adminCookie).expect(200);
    expect(resolved.body).toMatchObject({ status: 'PAID' });
    expect(await stock(milkId)).toBe(3);
    expect(await stock(yogurtId)).toBe(2);
  });

  it('restores a declined payment reservation once when cancellation and callback race', async () => {
    const order = await createOrder();
    await initialize(order.id).expect(200);
    const stored = await checkout(order.id);
    providerOverrides = { paymentStatus: 'FAILURE', fraudStatus: -1 };
    const [cancelled] = await Promise.all([
      orderAction('/orders/' + order.id + '/cancel').expect(200),
      callback(stored.id, stored.token!).expect(303),
    ]);
    expect(cancelled.body).toMatchObject({ status: 'PAYMENT_FAILED' });
    expect(await prisma.payment.count({ where: { orderId: order.id } })).toBe(
      1,
    );
    expect(await stock(milkId)).toBe(5);
    expect(await stock(yogurtId)).toBe(3);
  });

  it('restocks a full refund once after admin verification and keeps unverified refunds reserved', async () => {
    const order = await createOrder();
    const customerPath = '/orders/' + order.id + '/refund';
    const adminPath = '/admin/orders/' + order.id + '/refund/verify';
    await orderAction(customerPath).expect(409);
    await initialize(order.id).expect(200);
    await verify(order.id).expect(200);
    const stored = await checkout(order.id);
    await orderAction(customerPath, otherCookie).expect(404);
    await orderAction(adminPath, adminCookie).expect(409);
    await orderAction(adminPath).expect(403);

    const requested = await orderAction(customerPath).expect(200);
    expect(requested.body).toMatchObject({
      status: 'PAID',
      refund: { status: 'REQUESTED', completedAt: null },
    });
    await orderAction(customerPath).expect(200).expect(requested.body);
    await orderAction(adminPath, adminCookie).expect(409);
    expect(provider.isFullyRefunded).toHaveBeenCalledWith({
      paymentId: 'sandbox-payment-' + stored.id,
      conversationId: stored.id,
      amount: order.totalAmount,
      currency: 'TRY',
    });
    expect(await stock(milkId)).toBe(3);
    expect(await stock(yogurtId)).toBe(2);

    provider.isFullyRefunded.mockResolvedValue(true);
    const responses = await Promise.all([
      orderAction(adminPath, adminCookie).expect(200),
      orderAction(adminPath, adminCookie).expect(200),
    ]);
    for (const response of responses)
      expect(response.body).toMatchObject({
        status: 'REFUNDED',
        refund: { status: 'REFUNDED', completedAt: expect.any(String) },
        delivery: null,
      });
    expect(await stock(milkId)).toBe(5);
    expect(await stock(yogurtId)).toBe(3);
    expect(await prisma.payment.count({ where: { orderId: order.id } })).toBe(
      1,
    );
    const report = await request(app.getHttpServer())
      .get('/admin/reports/sales')
      .set('Cookie', adminCookie)
      .expect(200);
    expect(report.body).toMatchObject({
      summary: { orderCount: 0, revenue: '0.00' },
    });
  });
  it('blocks a new hosted checkout while the Quick Tunnel is unreachable', async () => {
    const order = await createOrder();
    process.env.IYZICO_SANDBOX_CALLBACK_BASE_URL =
      'https://offline-tunnel.trycloudflare.com';
    const probe = vi
      .spyOn(globalThis, 'fetch')
      .mockRejectedValue(new TypeError('No DNS record'));
    try {
      const config = await request(app.getHttpServer())
        .get('/payments/config')
        .set('Cookie', cookie)
        .expect(200);
      expect(config.body).toMatchObject({ configured: false });
      await initialize(order.id).expect(503);
      expect(provider.initialize).not.toHaveBeenCalled();
      expect(
        await prisma.iyzicoCheckout.count({ where: { orderId: order.id } }),
      ).toBe(0);
    } finally {
      probe.mockRestore();
    }
  });

  it('hides an old hosted form after rotating the callback address but still verifies its payment', async () => {
    const order = await createOrder();
    expect(
      view(await initialize(order.id).expect(200)).paymentPageUrl,
    ).not.toBeNull();
    process.env.IYZICO_SANDBOX_CALLBACK_BASE_URL =
      'https://renewed-callback.example';
    expect(view(await read(order.id).expect(200))).toMatchObject({
      status: 'READY',
      paymentPageUrl: null,
      message: expect.stringContaining('eski bir dönüş adresine'),
    });
    expect(view(await verify(order.id).expect(200)).order.status).toBe('PAID');
    expect(provider.initialize).toHaveBeenCalledTimes(1);
  });
});
