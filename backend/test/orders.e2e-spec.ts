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
  recipientName: 'Sipariş Test Kullanıcısı',
  phone: '+905321234567',
  city: 'İstanbul',
  district: 'Kadıköy',
  neighborhood: 'Caferağa',
  addressLine: 'Sipariş Test Sokak No: 12 Daire: 3',
  postalCode: '34710',
};

type OrderDto = {
  id: string;
  status: 'PENDING_PAYMENT' | 'PAID' | 'PAYMENT_FAILED' | 'CANCELLED';
  currency: 'TRY';
  totalAmount: string;
  createdAt: string;
  deliveryAddress: typeof shipping & { id: number; postalCode: string | null };
  items: {
    productId: number | null;
    name: string;
    slug: string;
    quantity: number;
    unitPrice: string;
    lineTotal: string;
  }[];
};

function orderDto(response: { body: unknown }): OrderDto {
  return response.body as OrderDto;
}

describe('Orders and stock (e2e)', () => {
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
  let inactiveId: number;
  let categoryId: number;

  async function cleanTestData() {
    // Orders retain their owners with a restrictive FK; order items cascade.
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
        name: `Sipariş testi ${label}`,
        email: `${label}@orders-api-test.invalid`,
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

  function body(
    items = [
      { productId: milkId, quantity: 2 },
      { productId: yogurtId, quantity: 1 },
    ],
    destination = addressId,
  ) {
    return { addressId: destination, items };
  }

  function createOrder(
    payload: unknown = body(),
    key: string | null = randomUUID(),
    accountCookie = cookie,
  ) {
    const pending = request(app.getHttpServer())
      .post('/orders')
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
      throw new Error('Order tests may only use sepetim_test.');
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
        data: {
          ...shipping,
          title: 'Diğer ev',
          userId: otherUserId,
          isSelected: true,
        },
      })
    ).id;
    const category = await prisma.category.create({
      data: { name: 'Sipariş test ürünleri', slug: 'order-test-category' },
    });
    categoryId = category.id;
    milkId = (
      await prisma.product.create({
        data: {
          name: 'Test Süt',
          slug: 'order-test-milk',
          price: '49.90',
          purchasePrice: '31.25',
          stock: 5,
          categoryId,
        },
      })
    ).id;
    yogurtId = (
      await prisma.product.create({
        data: {
          name: 'Test Yoğurt',
          slug: 'order-test-yogurt',
          price: '89.90',
          purchasePrice: '66.00',
          stock: 3,
          categoryId,
        },
      })
    ).id;
    inactiveId = (
      await prisma.product.create({
        data: {
          name: 'Pasif ürün',
          slug: 'order-test-inactive',
          price: '35.00',
          stock: 5,
          categoryId,
          isActive: false,
        },
      })
    ).id;
  });

  it('requires authentication on creation, history, and detail and prevents caching', async () => {
    const id = randomUUID();
    await request(app.getHttpServer())
      .post('/orders')
      .set('Origin', origin)
      .set('Idempotency-Key', randomUUID())
      .send(body())
      .expect(401)
      .expect('Cache-Control', 'no-store');
    for (const path of ['/orders', `/orders/${id}`, '/ORDERS']) {
      await request(app.getHttpServer())
        .get(path)
        .expect(401)
        .expect('Cache-Control', 'no-store');
    }
    expect(await prisma.order.count()).toBe(0);
  });

  it('rejects admin accounts from all customer order routes', async () => {
    await createOrder(body(), randomUUID(), adminCookie).expect(403);
    for (const path of ['/orders', `/orders/${randomUUID()}`]) {
      await request(app.getHttpServer())
        .get(path)
        .set('Cookie', adminCookie)
        .expect(403);
    }
    expect(await prisma.order.count()).toBe(0);
    expect(await stock(milkId)).toBe(5);
  });

  it('creates an unpaid order from database prices and decreases all requested stocks once', async () => {
    const created = orderDto(
      await createOrder().expect(201).expect('Cache-Control', 'no-store'),
    );
    expect(created).toEqual({
      id: expect.stringMatching(uuidV4),
      status: 'PENDING_PAYMENT',
      currency: 'TRY',
      totalAmount: '189.70',
      payment: null,
      delivery: null,
      createdAt: expect.any(String),
      deliveryAddress: { id: addressId, ...shipping },
      items: expect.arrayContaining([
        {
          productId: milkId,
          name: 'Test Süt',
          slug: 'order-test-milk',
          quantity: 2,
          unitPrice: '49.90',
          lineTotal: '99.80',
        },
        {
          productId: yogurtId,
          name: 'Test Yoğurt',
          slug: 'order-test-yogurt',
          quantity: 1,
          unitPrice: '89.90',
          lineTotal: '89.90',
        },
      ]),
    });
    expect(created.items).toHaveLength(2);
    expect(new Date(created.createdAt).toISOString()).toBe(created.createdAt);
    expect(await stock(milkId)).toBe(3);
    expect(await stock(yogurtId)).toBe(2);
    expect(await prisma.order.count({ where: { userId } })).toBe(1);
    expect(await prisma.orderItem.count()).toBe(2);
  });

  it('uses a price changed before checkout rather than a previously viewed catalog price', async () => {
    await prisma.product.update({
      where: { id: milkId },
      data: { price: '59.95' },
    });
    const created = orderDto(
      await createOrder(body([{ productId: milkId, quantity: 2 }])).expect(201),
    );
    expect(created.items[0].unitPrice).toBe('59.95');
    expect(created.items[0].lineTotal).toBe('119.90');
    expect(created.totalAmount).toBe('119.90');
  });

  it('supports zero-priced products without invalid totals or skipped stock deductions', async () => {
    await prisma.product.update({
      where: { id: milkId },
      data: { price: '0' },
    });
    const created = orderDto(
      await createOrder(body([{ productId: milkId, quantity: 2 }])).expect(201),
    );
    expect(created.totalAmount).toBe('0.00');
    expect(created.items[0].unitPrice).toBe('0.00');
    expect(created.items[0].lineTotal).toBe('0.00');
    expect(await stock(milkId)).toBe(3);
  });

  it('preserves exact cents for the largest allowed quantity and product price', async () => {
    await prisma.product.update({
      where: { id: milkId },
      data: { price: '99999999.99', stock: 2_147_483_647 },
    });
    const created = orderDto(
      await createOrder(
        body([{ productId: milkId, quantity: 2_147_483_647 }]),
      ).expect(201),
    );
    expect(created.items[0].unitPrice).toBe('99999999.99');
    expect(created.items[0].lineTotal).toBe('214748364678525163.53');
    expect(created.totalAmount).toBe('214748364678525163.53');
    expect(await stock(milkId)).toBe(0);
  });

  it('returns no orders until the customer has created one', async () => {
    await request(app.getHttpServer())
      .get('/orders')
      .set('Cookie', cookie)
      .expect(200)
      .expect('Cache-Control', 'no-store')
      .expect([]);
  });

  it('returns only the owner history in newest-first order and the exact public detail', async () => {
    const first = orderDto(
      await createOrder(body([{ productId: milkId, quantity: 1 }])).expect(201),
    );
    await prisma.order.update({
      where: { id: first.id },
      data: { createdAt: new Date('2020-01-01T12:00:00.000Z') },
    });
    const second = orderDto(
      await createOrder(body([{ productId: yogurtId, quantity: 1 }])).expect(
        201,
      ),
    );
    const other = orderDto(
      await createOrder(
        body([{ productId: milkId, quantity: 1 }], otherAddressId),
        randomUUID(),
        otherCookie,
      ).expect(201),
    );
    const history = await request(app.getHttpServer())
      .get('/orders')
      .set('Cookie', cookie)
      .expect(200)
      .expect('Cache-Control', 'no-store');
    const orders = history.body as OrderDto[];
    expect(orders.map((order) => order.id)).toEqual([second.id, first.id]);
    expect(orders[0]).toEqual(second);
    await request(app.getHttpServer())
      .get(`/orders/${second.id}`)
      .set('Cookie', cookie)
      .expect(200)
      .expect('Cache-Control', 'no-store')
      .expect(second);
    await request(app.getHttpServer())
      .get('/orders')
      .set('Cookie', otherCookie)
      .expect(200)
      .expect([other]);
  });

  it('returns the same 404 for another customer order and a missing UUID', async () => {
    const other = orderDto(
      await createOrder(
        body([{ productId: milkId, quantity: 1 }], otherAddressId),
        randomUUID(),
        otherCookie,
      ).expect(201),
    );
    const foreign = await request(app.getHttpServer())
      .get(`/orders/${other.id}`)
      .set('Cookie', cookie)
      .expect(404);
    const missing = await request(app.getHttpServer())
      .get(`/orders/${randomUUID()}`)
      .set('Cookie', cookie)
      .expect(404);
    expect(foreign.body).toEqual(missing.body);
    expect(await prisma.order.count()).toBe(1);
  });

  it('rejects malformed detail identifiers', async () => {
    for (const id of [
      '1',
      'invalid',
      '00000000-0000-0000-0000-000000000000',
      `${randomUUID()}extra`,
    ]) {
      await request(app.getHttpServer())
        .get(`/orders/${id}`)
        .set('Cookie', cookie)
        .expect(400);
    }
  });

  it('requires a UUID v4 idempotency header before creating an order', async () => {
    for (const key of [
      null,
      '',
      'invalid',
      '00000000-0000-1000-8000-000000000000',
      `${randomUUID()}extra`,
    ]) {
      await createOrder(body(), key).expect(400);
    }
    expect(await prisma.order.count()).toBe(0);
    expect(await stock(milkId)).toBe(5);
    expect(await stock(yogurtId)).toBe(3);
  });

  it('strictly validates the address and item payload and refuses client-controlled amounts or ownership', async () => {
    const valid = body();
    const invalid: unknown[] = [
      {},
      null,
      [],
      { ...valid, addressId: 0 },
      { ...valid, addressId: -1 },
      { ...valid, addressId: 2_147_483_648 },
      { ...valid, addressId: String(addressId) },
      { ...valid, addressId: 1.5 },
      { addressId },
      { ...valid, items: [] },
      { ...valid, items: 'products' },
      { ...valid, items: [null] },
      { ...valid, items: [[]] },
      { ...valid, items: [{}] },
      { ...valid, items: [{ productId: 0, quantity: 1 }] },
      { ...valid, items: [{ productId: -1, quantity: 1 }] },
      { ...valid, items: [{ productId: 2_147_483_648, quantity: 1 }] },
      { ...valid, items: [{ productId: String(milkId), quantity: 1 }] },
      { ...valid, items: [{ productId: milkId, quantity: '1' }] },
      { ...valid, items: [{ productId: milkId, quantity: 0 }] },
      { ...valid, items: [{ productId: milkId, quantity: -1 }] },
      { ...valid, items: [{ productId: milkId, quantity: 1.5 }] },
      { ...valid, items: [{ productId: milkId, quantity: 2_147_483_648 }] },
      {
        ...valid,
        items: [{ productId: milkId, quantity: 1, unitPrice: '0.01' }],
      },
      {
        ...valid,
        items: [{ productId: milkId, quantity: 1, name: 'Fake product' }],
      },
      {
        ...valid,
        items: [
          { productId: milkId, quantity: 1 },
          { productId: milkId, quantity: 1 },
        ],
      },
      {
        ...valid,
        items: Array.from({ length: 101 }, (_, index) => ({
          productId: index + 1,
          quantity: 1,
        })),
      },
      { ...valid, userId: otherUserId },
      { ...valid, totalAmount: '0.01' },
      { ...valid, currency: 'USD' },
      { ...valid, status: 'PAID' },
    ];
    for (const payload of invalid) await createOrder(payload).expect(400);
    expect(await prisma.order.count()).toBe(0);
    expect(await stock(milkId)).toBe(5);
    expect(await stock(yogurtId)).toBe(3);
  });

  it('rejects foreign or missing delivery addresses without changing stock or saving an order', async () => {
    const foreign = await createOrder(body(undefined, otherAddressId)).expect(
      404,
    );
    const missing = await createOrder(body(undefined, 2_147_483_647)).expect(
      404,
    );
    expect(foreign.body).toEqual(missing.body);
    expect(await prisma.order.count()).toBe(0);
    expect(await stock(milkId)).toBe(5);
    expect(await stock(yogurtId)).toBe(3);
  });

  it('rejects inactive, missing, or insufficient-stock products without partial deductions', async () => {
    for (const items of [
      [
        { productId: milkId, quantity: 1 },
        { productId: yogurtId, quantity: 4 },
      ],
      [
        { productId: milkId, quantity: 1 },
        { productId: inactiveId, quantity: 1 },
      ],
      [
        { productId: milkId, quantity: 1 },
        { productId: 2_147_483_647, quantity: 1 },
      ],
    ]) {
      await createOrder(body(items)).expect(409);
      expect(await stock(milkId)).toBe(5);
      expect(await stock(yogurtId)).toBe(3);
      expect(await stock(inactiveId)).toBe(5);
      expect(await prisma.order.count()).toBe(0);
      expect(await prisma.orderItem.count()).toBe(0);
    }
  });

  it('replays the same request and key without another stock deduction', async () => {
    const key = randomUUID();
    const first = orderDto(await createOrder(body(), key).expect(201));
    await createOrder(body(), key).expect(201).expect(first);
    expect(await prisma.order.count()).toBe(1);
    expect(await prisma.orderItem.count()).toBe(2);
    expect(await stock(milkId)).toBe(3);
    expect(await stock(yogurtId)).toBe(2);
  });

  it('canonicalizes item order and UUID key casing when checking idempotent requests', async () => {
    const key = randomUUID();
    const first = orderDto(await createOrder(body(), key).expect(201));
    await createOrder(
      body([
        { productId: yogurtId, quantity: 1 },
        { productId: milkId, quantity: 2 },
      ]),
      key.toUpperCase(),
    )
      .expect(201)
      .expect(first);
    expect(await prisma.order.count()).toBe(1);
    expect(await stock(milkId)).toBe(3);
  });

  it('rejects a different payload reused under an existing key', async () => {
    const key = randomUUID();
    await createOrder(body(), key).expect(201);
    await createOrder(body([{ productId: milkId, quantity: 1 }]), key).expect(
      409,
    );
    expect(await prisma.order.count()).toBe(1);
    expect(await stock(milkId)).toBe(3);
    expect(await stock(yogurtId)).toBe(2);
  });

  it('scopes idempotency keys to the customer rather than globally', async () => {
    const key = randomUUID();
    const first = orderDto(
      await createOrder(body([{ productId: milkId, quantity: 1 }]), key).expect(
        201,
      ),
    );
    const other = orderDto(
      await createOrder(
        body([{ productId: milkId, quantity: 1 }], otherAddressId),
        key,
        otherCookie,
      ).expect(201),
    );
    expect(other.id).not.toBe(first.id);
    expect(await prisma.order.count()).toBe(2);
    expect(await stock(milkId)).toBe(3);
  });

  it('replays an existing order before checking deleted addresses, changed products, or depleted stock', async () => {
    const key = randomUUID();
    const payload = body([{ productId: milkId, quantity: 5 }]);
    const first = orderDto(await createOrder(payload, key).expect(201));
    expect(await stock(milkId)).toBe(0);
    await prisma.address.delete({ where: { id: addressId } });
    await prisma.product.update({
      where: { id: milkId },
      data: { price: '99.90', name: 'Değişmiş ürün', isActive: false },
    });
    await createOrder(payload, key).expect(201).expect(first);
    expect(await prisma.order.count()).toBe(1);
    expect(await stock(milkId)).toBe(0);
  });

  it('preserves product and shipping snapshots after their source records are edited or deleted', async () => {
    const created = orderDto(
      await createOrder(body([{ productId: milkId, quantity: 1 }])).expect(201),
    );
    await prisma.address.update({
      where: { id: addressId },
      data: {
        addressLine: 'Başka Sokak No: 50 Daire: 7',
        recipientName: 'Farklı Alıcı',
        title: 'Yeni ev',
      },
    });
    await prisma.product.update({
      where: { id: milkId },
      data: { name: 'Farklı Süt', slug: 'changed-order-milk', price: '79.90' },
    });
    await request(app.getHttpServer())
      .get(`/orders/${created.id}`)
      .set('Cookie', cookie)
      .expect(200)
      .expect(created);
    await prisma.address.delete({ where: { id: addressId } });
    await prisma.product.delete({ where: { id: milkId } });
    const afterDeletion = orderDto(
      await request(app.getHttpServer())
        .get(`/orders/${created.id}`)
        .set('Cookie', cookie)
        .expect(200),
    );
    expect(afterDeletion).toEqual(created);
    expect(await prisma.order.count()).toBe(1);
    expect(await prisma.orderItem.count()).toBe(1);
  });

  it('prevents a customer with existing orders from being deleted through the restrictive owner FK', async () => {
    await createOrder().expect(201);
    await expect(
      prisma.user.delete({ where: { id: userId } }),
    ).rejects.toThrow();
    expect(await prisma.order.count({ where: { userId } })).toBe(1);
    expect(
      await prisma.user.findUnique({ where: { id: userId } }),
    ).not.toBeNull();
  });

  it('serializes concurrent retries using the same key into one order and one deduction', async () => {
    const key = randomUUID();
    const payload = body([{ productId: milkId, quantity: 2 }]);
    const [first, replay] = await Promise.all([
      createOrder(payload, key),
      createOrder(payload, key),
    ]);
    expect([first.status, replay.status]).toEqual([201, 201]);
    expect(first.body).toEqual(replay.body);
    expect(await prisma.order.count()).toBe(1);
    expect(await stock(milkId)).toBe(3);
  });

  it('prevents overselling when different customers race for the last unit', async () => {
    await prisma.product.update({ where: { id: milkId }, data: { stock: 1 } });
    const responses = await Promise.all([
      createOrder(body([{ productId: milkId, quantity: 1 }])),
      createOrder(
        body([{ productId: milkId, quantity: 1 }], otherAddressId),
        randomUUID(),
        otherCookie,
      ),
    ]);
    expect(
      responses
        .map((response) => response.status)
        .sort((left, right) => left - right),
    ).toEqual([201, 409]);
    expect(await stock(milkId)).toBe(0);
    expect(await prisma.order.count()).toBe(1);
    expect(await prisma.orderItem.count()).toBe(1);
  });

  it('locks products consistently when customers submit the same products in opposite orders', async () => {
    await prisma.product.updateMany({
      where: { id: { in: [milkId, yogurtId] } },
      data: { stock: 2 },
    });
    const responses = await Promise.all([
      createOrder(
        body([
          { productId: milkId, quantity: 1 },
          { productId: yogurtId, quantity: 1 },
        ]),
      ),
      createOrder(
        body(
          [
            { productId: yogurtId, quantity: 1 },
            { productId: milkId, quantity: 1 },
          ],
          otherAddressId,
        ),
        randomUUID(),
        otherCookie,
      ),
    ]);
    expect(responses.map((response) => response.status)).toEqual([201, 201]);
    expect(await stock(milkId)).toBe(0);
    expect(await stock(yogurtId)).toBe(0);
    expect(await prisma.order.count()).toBe(2);
  });

  it('blocks cross-site order creation without reserving stock or creating records', async () => {
    await request(app.getHttpServer())
      .post('/orders')
      .set('Cookie', cookie)
      .set('Origin', 'https://evil.example')
      .set('Sec-Fetch-Site', 'cross-site')
      .set('Idempotency-Key', randomUUID())
      .send(body())
      .expect(403);
    expect(await prisma.order.count()).toBe(0);
    expect(await stock(milkId)).toBe(5);
    expect(await stock(yogurtId)).toBe(3);
  });

  afterEach(async () => {
    try {
      if (prisma) await cleanTestData();
    } finally {
      await app?.close();
    }
  });
  function cart(path = '', accountCookie = cookie, account = userId) {
    const client = request(app.getHttpServer());
    return (path ? client.post('/cart/' + path) : client.get('/cart'))
      .set('Origin', origin)
      .set('Cookie', accountCookie)
      .set('X-Sepetim-Account-Id', String(account));
  }

  it('keeps carts per account and merges concurrent operations from two sessions without duplicating retries', async () => {
    const secondToken = randomBytes(32).toString('base64url');
    await prisma.authSession.create({
      data: {
        userId,
        tokenHash: createHash('sha256').update(secondToken).digest('hex'),
        expiresAt: new Date(Date.now() + 60_000),
      },
    });
    const secondCookie = 'sepetim_session=' + secondToken;
    const first = { productId: milkId, delta: 1, operationId: randomUUID() };
    const second = { ...first, operationId: randomUUID() };
    await Promise.all([
      cart('changes').send(first).expect(200),
      cart('changes', secondCookie).send(second).expect(200),
    ]);

    await cart('changes')
      .send(first)
      .expect(200)
      .expect((reply) =>
        expect(reply.body).toMatchObject({
          version: '2',
          items: [{ quantity: 2 }],
        }),
      );
    await cart('changes')
      .send({ ...first, delta: -1 })
      .expect(409);
    await cart('', secondCookie)
      .expect(200)
      .expect('Cache-Control', 'no-store')
      .expect((reply) =>
        expect(reply.body).toMatchObject({
          version: '2',
          items: [{ product: { id: milkId }, quantity: 2 }],
        }),
      );
    await cart('changes', otherCookie).send(first).expect(403);
    await cart('', otherCookie, otherUserId)
      .expect(200)
      .expect((reply) =>
        expect(reply.body).toMatchObject({ version: '0', items: [] }),
      );
    await cart('', adminCookie).expect(403);
  });

  it('imports old cart quantities once, with stock bounds', async () => {
    const slug = (
      await prisma.product.findUniqueOrThrow({ where: { id: milkId } })
    ).slug;
    const currentStock = await stock(milkId);
    const legacy = { items: [{ slug, quantity: currentStock + 8 }] };
    await cart('import')
      .send(legacy)
      .expect(200)
      .expect((reply) =>
        expect(reply.body).toMatchObject({
          version: '1',
          items: [{ quantity: currentStock }],
        }),
      );
    await cart('changes')
      .send({ productId: milkId, operationId: randomUUID(), remove: true })
      .expect(200);
    await cart('import')
      .send(legacy)
      .expect(200)
      .expect((reply) =>
        expect(reply.body).toMatchObject({ version: '2', items: [] }),
      );
  });

  it('rejects a stale checkout and consumes the verified server cart only once on replay', async () => {
    const mutation = () =>
      cart('changes')
        .send({ productId: milkId, delta: 1, operationId: randomUUID() })
        .expect(200);
    const requestBody = {
      ...body([{ productId: milkId, quantity: 1 }]),
      cartVersion: '1',
    };
    const initialStock = await stock(milkId);
    await mutation();
    await mutation();
    await createOrder(requestBody)
      .set('X-Sepetim-Account-Id', String(userId))
      .expect(409);
    expect(await stock(milkId)).toBe(initialStock);
    await cart()
      .expect(200)
      .expect((reply) =>
        expect(reply.body).toMatchObject({
          version: '2',
          items: [{ quantity: 2 }],
        }),
      );

    const key = randomUUID();
    const checkoutBody = { ...requestBody, cartVersion: '2' };
    const created = orderDto(
      await createOrder(checkoutBody, key)
        .set('X-Sepetim-Account-Id', String(userId))
        .expect(201),
    );
    const replay = orderDto(
      await createOrder(checkoutBody, key)
        .set('X-Sepetim-Account-Id', String(userId))
        .expect(201),
    );
    expect(replay.id).toBe(created.id);
    expect(await stock(milkId)).toBe(initialStock - 1);
    await cart()
      .expect(200)
      .expect((reply) =>
        expect(reply.body).toMatchObject({
          version: '3',
          items: [{ quantity: 1 }],
        }),
      );
  });
});
