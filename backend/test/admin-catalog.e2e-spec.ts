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

type AdminProduct = {
  id: number;
  name: string;
  slug: string;
  description: string | null;
  imageUrl: string | null;
  price: string;
  purchasePrice: string | null;
  stock: number;
  isActive: boolean;
  category: { id: number; name: string; slug: string };
};
type AdminCategory = {
  id: number;
  name: string;
  slug: string;
  productCount: number;
};
type StockReceipt = {
  id: string;
  productId: number;
  productName: string;
  productSlug: string;
  quantity: number;
  unitCost: string;
  totalCost: string;
  stockBefore: number;
  stockAfter: number;
  supplier: string | null;
  note: string | null;
  createdBy: { id: number | null; name: string };
  createdAt: string;
};

function receiptDto(response: { body: unknown }): StockReceipt {
  return response.body as StockReceipt;
}

describe('Admin catalog and inventory receipts (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let adminId: number;
  let adminCookie: string;
  let otherAdminId: number;
  let otherAdminCookie: string;
  let customerId: number;
  let customerCookie: string;
  let addressId: number;
  let categoryId: number;
  let milkId: number;
  let yogurtId: number;

  async function cleanTestData() {
    await prisma.order.deleteMany();
    await prisma.stockReceipt.deleteMany();
    await prisma.address.deleteMany();
    await prisma.authSession.deleteMany();
    await prisma.user.deleteMany();
    await prisma.product.deleteMany();
    await prisma.category.deleteMany();
  }

  async function accountSession(label: string, role: 'ADMIN' | 'CUSTOMER') {
    const user = await prisma.user.create({
      data: {
        name: `Katalog Yönetici ${label}`,
        email: `${label.toLowerCase()}@admin-catalog-test.invalid`,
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

  function write(
    method: 'post' | 'patch' | 'delete',
    path: string,
    body: unknown,
    accountCookie = adminCookie,
  ) {
    return request(app.getHttpServer())
      [method](path)
      .set('Origin', origin)
      .set('Cookie', accountCookie)
      .set('Content-Type', 'application/json')
      .send(JSON.stringify(body));
  }

  function productInput(overrides: Record<string, unknown> = {}) {
    return {
      name: 'Yeni Süt',
      slug: 'admin-catalog-new-milk',
      description: null,
      price: '49.90',
      purchasePrice: null,
      categoryId,
      isActive: true,
      ...overrides,
    };
  }

  function receive(
    productId: number | string = milkId,
    body: unknown = { quantity: 3, unitCost: '12.50' },
    key: string | null = randomUUID(),
    accountCookie = adminCookie,
  ) {
    const pending = request(app.getHttpServer())
      .post(`/admin/products/${productId}/stock-receipts`)
      .set('Origin', origin)
      .set('Cookie', accountCookie)
      .set('Content-Type', 'application/json');
    if (key !== null) pending.set('Idempotency-Key', key);
    return pending.send(JSON.stringify(body));
  }

  async function product(id = milkId) {
    return prisma.product.findUniqueOrThrow({ where: { id } });
  }

  function customerOrder(quantity = 2) {
    return request(app.getHttpServer())
      .post('/orders')
      .set('Origin', origin)
      .set('Cookie', customerCookie)
      .set('Idempotency-Key', randomUUID())
      .send({ addressId, items: [{ productId: milkId, quantity }] });
  }

  beforeEach(async () => {
    if (new URL(process.env.DATABASE_URL ?? '').pathname !== '/sepetim_test') {
      throw new Error('Admin catalog tests may only use sepetim_test.');
    }
    const moduleFixture = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication();
    configureApplication(app);
    await app.init();
    prisma = app.get<PrismaService>(PrismaService);
    await cleanTestData();
    const first = await accountSession('A', 'ADMIN');
    adminId = first.id;
    adminCookie = first.cookie;
    const second = await accountSession('B', 'ADMIN');
    otherAdminId = second.id;
    otherAdminCookie = second.cookie;
    const customer = await accountSession('customer', 'CUSTOMER');
    customerId = customer.id;
    customerCookie = customer.cookie;
    addressId = (
      await prisma.address.create({
        data: {
          userId: customerId,
          title: 'Ev',
          recipientName: 'Katalog Test Müşterisi',
          phone: '+905321234567',
          city: 'İstanbul',
          district: 'Kadıköy',
          neighborhood: 'Caferağa',
          addressLine: 'Katalog Test Sokak No: 12 Daire: 3',
          postalCode: '34710',
          isSelected: true,
        },
      })
    ).id;
    categoryId = (
      await prisma.category.create({
        data: { name: 'Katalog Süt Ürünleri', slug: 'admin-catalog-dairy' },
      })
    ).id;
    milkId = (
      await prisma.product.create({
        data: {
          name: 'Katalog Süt',
          slug: 'admin-catalog-milk',
          description: 'İlk süt açıklaması',
          price: '49.90',
          purchasePrice: '31.25',
          stock: 10,
          categoryId,
        },
      })
    ).id;
    yogurtId = (
      await prisma.product.create({
        data: {
          name: 'Katalog Yoğurt',
          slug: 'admin-catalog-yogurt',
          price: '89.90',
          purchasePrice: '66.00',
          stock: 5,
          categoryId,
        },
      })
    ).id;
  });

  it('requires admin authorization and no-store on every new catalog or receipt route', async () => {
    const routes = [
      ['post', '/admin/products', productInput()],
      ['patch', `/admin/products/${milkId}`, { name: 'Yeni isim' }],
      [
        'post',
        '/admin/categories',
        { name: 'Yeni kategori', slug: 'new-category' },
      ],
      ['patch', `/admin/categories/${categoryId}`, { name: 'Yeni kategori' }],
      ['delete', `/admin/categories/${categoryId}`, {}],
      [
        'post',
        `/admin/products/${milkId}/stock-receipts`,
        { quantity: 1, unitCost: '1.00' },
      ],
    ] as const;
    for (const [method, path, body] of routes) {
      await request(app.getHttpServer())
        [method](path)
        .set('Origin', origin)
        .set('Idempotency-Key', randomUUID())
        .send(body)
        .expect(401)
        .expect('Cache-Control', 'no-store');
      await request(app.getHttpServer())
        [method](path)
        .set('Origin', origin)
        .set('Cookie', customerCookie)
        .set('Idempotency-Key', randomUUID())
        .send(body)
        .expect(403)
        .expect('Cache-Control', 'no-store');
    }
    for (const path of ['/admin/categories', '/admin/stock-receipts']) {
      await request(app.getHttpServer())
        .get(path)
        .expect(401)
        .expect('Cache-Control', 'no-store');
      await request(app.getHttpServer())
        .get(path)
        .set('Cookie', customerCookie)
        .expect(403);
    }
    expect(await prisma.stockReceipt.count()).toBe(0);
    expect((await product()).stock).toBe(10);
    expect(await prisma.product.count()).toBe(2);
  });

  it('creates a normalized product with zero initial stock and exact admin fields', async () => {
    const response = await write(
      'post',
      '/admin/products',
      productInput({
        name: '  I\u0307nek Sütü  ',
        description: '  Ürün açıklaması  ',
        purchasePrice: '29.50',
      }),
    )
      .expect(201)
      .expect('Cache-Control', 'no-store');
    const created = response.body as AdminProduct;
    expect(created).toEqual({
      id: expect.any(Number),
      name: 'İnek Sütü',
      slug: 'admin-catalog-new-milk',
      description: 'Ürün açıklaması',
      imageUrl: null,
      price: '49.9',
      purchasePrice: '29.5',
      stock: 0,
      isActive: true,
      category: {
        id: categoryId,
        name: 'Katalog Süt Ürünleri',
        slug: 'admin-catalog-dairy',
      },
    });
    expect((await product(created.id)).stock).toBe(0);
    await request(app.getHttpServer())
      .get('/admin/products')
      .set('Cookie', adminCookie)
      .expect(200)
      .expect('Cache-Control', 'no-store')
      .expect((listing) => {
        const products = listing.body as AdminProduct[];
        expect(products.find((item) => item.id === created.id)).toEqual(
          created,
        );
      });
  });

  it('applies documented optional defaults and accepts zero or maximum decimal product prices', async () => {
    const response = await write('post', '/admin/products', {
      name: 'Ücretsiz ürün',
      slug: 'free-product',
      price: '0',
      categoryId,
    }).expect(201);
    expect(response.body).toMatchObject({
      price: '0',
      purchasePrice: null,
      description: null,
      stock: 0,
      isActive: true,
    });
    const maximum = await write(
      'post',
      '/admin/products',
      productInput({
        slug: 'maximum-product',
        price: '99999999.99',
        purchasePrice: '99999999.99',
        isActive: false,
      }),
    ).expect(201);
    expect(maximum.body.price).toBe('99999999.99');
    expect(maximum.body.purchasePrice).toBe('99999999.99');
    expect(maximum.body.isActive).toBe(false);
  });

  it('strictly validates product fields, money strings, immutable slugs, and forbidden direct stock or image writes', async () => {
    const invalidCreate: unknown[] = [
      {},
      null,
      [],
      productInput({ name: '  ' }),
      productInput({ name: 'A'.repeat(151) }),
      productInput({ name: 'Kötü\u0000isim' }),
      productInput({ slug: 'Uppercase-Slug' }),
      productInput({ slug: 'bad_slug' }),
      productInput({ slug: '-bad' }),
      productInput({ slug: 'bad--slug' }),
      productInput({ slug: 'Türkçe' }),
      productInput({ slug: 'a'.repeat(181) }),
      productInput({ description: 'x'.repeat(4001) }),
      productInput({ description: 12 }),
      productInput({ price: 12.5 }),
      productInput({ price: '-1' }),
      productInput({ price: '1e2' }),
      productInput({ price: '12,50' }),
      productInput({ price: '1.234' }),
      productInput({ price: '100000000' }),
      productInput({ price: ' 12.50 ' }),
      productInput({ purchasePrice: -1 }),
      productInput({ purchasePrice: '1.234' }),
      productInput({ categoryId: String(categoryId) }),
      productInput({ categoryId: 0 }),
      productInput({ categoryId: 2_147_483_648 }),
      productInput({ isActive: 'true' }),
      productInput({ stock: 500 }),
      productInput({ imageUrl: 'https://example.com/image.jpg' }),
      productInput({ userId: customerId }),
    ];
    for (const body of invalidCreate)
      await write('post', '/admin/products', body).expect(400);
    for (const body of [
      {},
      null,
      [],
      { stock: 100 },
      { slug: 'changed-slug' },
      { imageUrl: null },
      { name: '  ' },
      { price: '-0.01' },
      { isActive: 'false' },
    ]) {
      await write('patch', `/admin/products/${milkId}`, body).expect(400);
    }
    expect(await prisma.product.count()).toBe(2);
    expect((await product()).stock).toBe(10);
    expect((await product()).slug).toBe('admin-catalog-milk');
  });

  it('rejects nonexistent categories without partial product creation or changes', async () => {
    await write(
      'post',
      '/admin/products',
      productInput({ categoryId: 2_147_483_647 }),
    ).expect(404);
    await write('patch', `/admin/products/${milkId}`, {
      name: 'Kayıtsız değişiklik',
      categoryId: 2_147_483_647,
    }).expect(404);
    expect(await prisma.product.count()).toBe(2);
    expect((await product()).name).toBe('Katalog Süt');
  });

  it('updates product metadata and category while keeping its slug and stock unchanged', async () => {
    const category = (
      await write('post', '/admin/categories', {
        name: 'Diğer ürünler',
        slug: 'other-products',
      }).expect(201)
    ).body as AdminCategory;
    const updated = (
      await write('patch', `/admin/products/${milkId}`, {
        name: '  Yeni ürün adı  ',
        description: null,
        price: '59.95',
        purchasePrice: null,
        categoryId: category.id,
        isActive: false,
      })
        .expect(200)
        .expect('Cache-Control', 'no-store')
    ).body as AdminProduct;
    expect(updated).toMatchObject({
      name: 'Yeni ürün adı',
      description: null,
      price: '59.95',
      purchasePrice: null,
      isActive: false,
      stock: 10,
      slug: 'admin-catalog-milk',
      category: { id: category.id, name: category.name, slug: category.slug },
    });
    const listing = await request(app.getHttpServer())
      .get('/products')
      .expect(200);
    expect(
      (listing.body as Array<{ id: number }>).some(
        (item) => item.id === milkId,
      ),
    ).toBe(false);
    await request(app.getHttpServer())
      .get('/products/admin-catalog-milk')
      .expect(404);
  });

  it('handles duplicate product and category slugs including concurrent admins as conflicts', async () => {
    const products = await Promise.all([
      write('post', '/admin/products', productInput(), adminCookie),
      write('post', '/admin/products', productInput(), otherAdminCookie),
    ]);
    expect(
      products.map((response) => response.status).sort((a, b) => a - b),
    ).toEqual([201, 409]);
    const categories = await Promise.all([
      write(
        'post',
        '/admin/categories',
        { name: 'Yeni kategori', slug: 'same-category' },
        adminCookie,
      ),
      write(
        'post',
        '/admin/categories',
        { name: 'Diğer kategori', slug: 'same-category' },
        otherAdminCookie,
      ),
    ]);
    expect(
      categories.map((response) => response.status).sort((a, b) => a - b),
    ).toEqual([201, 409]);
    expect(await prisma.product.count()).toBe(3);
  });

  it('lists category product counts including inactive products and updates only category names', async () => {
    await prisma.product.update({
      where: { id: yogurtId },
      data: { isActive: false },
    });
    const empty = (
      await write('post', '/admin/categories', {
        name: '  I\u0307çecekler  ',
        slug: 'drinks',
      }).expect(201)
    ).body as AdminCategory;
    expect(empty).toEqual({
      id: expect.any(Number),
      name: 'İçecekler',
      slug: 'drinks',
      productCount: 0,
    });
    const response = await request(app.getHttpServer())
      .get('/admin/categories')
      .set('Cookie', adminCookie)
      .expect(200)
      .expect('Cache-Control', 'no-store');
    expect(response.body).toEqual(
      expect.arrayContaining([
        {
          id: categoryId,
          name: 'Katalog Süt Ürünleri',
          slug: 'admin-catalog-dairy',
          productCount: 2,
        },
        empty,
      ]),
    );
    await write('patch', `/admin/categories/${empty.id}`, {
      name: '  Yeni içecekler  ',
    })
      .expect(200)
      .expect({ ...empty, name: 'Yeni içecekler' });
    await write('patch', `/admin/categories/${empty.id}`, {
      slug: 'changed',
    }).expect(400);
    await write('patch', `/admin/categories/${empty.id}`, {
      name: 'Yeni',
      slug: 'changed',
    }).expect(400);
  });

  it('validates category fields and deletes only empty categories', async () => {
    for (const body of [
      {},
      null,
      [],
      { name: '  ', slug: 'bad' },
      { name: 'x'.repeat(101), slug: 'bad' },
      { name: 'İsim', slug: 'Uppercase' },
      { name: 'İsim', slug: 'a'.repeat(121) },
      { name: 'İsim', slug: 'good', productCount: 0 },
    ]) {
      await write('post', '/admin/categories', body).expect(400);
    }
    await write('delete', `/admin/categories/${categoryId}`, {}).expect(409);
    expect(
      await prisma.category.findUnique({ where: { id: categoryId } }),
    ).not.toBeNull();
    const empty = (
      await write('post', '/admin/categories', {
        name: 'Boş kategori',
        slug: 'empty-category',
      }).expect(201)
    ).body as AdminCategory;
    await write('delete', `/admin/categories/${empty.id}`, {})
      .expect(204)
      .expect('Cache-Control', 'no-store');
    expect(
      await prisma.category.findUnique({ where: { id: empty.id } }),
    ).toBeNull();
    await write('delete', `/admin/categories/${empty.id}`, {}).expect(404);
  });

  it('validates product, category, and receipt filter identifiers', async () => {
    for (const id of ['0', '-1', 'abc', '01', '1.5', '2147483648']) {
      await write('patch', `/admin/products/${id}`, {
        name: 'Geçerli isim',
      }).expect(400);
      await write('patch', `/admin/categories/${id}`, {
        name: 'Geçerli isim',
      }).expect(400);
      await write('delete', `/admin/categories/${id}`, {}).expect(400);
      await receive(id).expect(400);
      await request(app.getHttpServer())
        .get(`/admin/stock-receipts?productId=${id}`)
        .set('Cookie', adminCookie)
        .expect(400);
    }
    await write('patch', '/admin/products/2147483647', {
      name: 'Geçerli isim',
    }).expect(404);
    await write('patch', '/admin/categories/2147483647', {
      name: 'Geçerli isim',
    }).expect(404);
    await receive(2_147_483_647).expect(404);
    expect(await prisma.stockReceipt.count()).toBe(0);
  });

  it('records an atomic real stock receipt and updates the last purchase price without changing the sale price', async () => {
    const receipt = receiptDto(
      await receive(milkId, {
        quantity: 3,
        unitCost: '12.50',
        supplier: '  I\u0307lk Tedarikçi  ',
        note: '  İlk parti\r\nSoğuk zincir  ',
      })
        .expect(201)
        .expect('Cache-Control', 'no-store'),
    );
    expect(receipt).toEqual({
      id: expect.stringMatching(uuidV4),
      productId: milkId,
      productName: 'Katalog Süt',
      productSlug: 'admin-catalog-milk',
      quantity: 3,
      unitCost: '12.50',
      totalCost: '37.50',
      stockBefore: 10,
      stockAfter: 13,
      supplier: 'İlk Tedarikçi',
      note: 'İlk parti\nSoğuk zincir',
      createdBy: { id: adminId, name: 'Katalog Yönetici A' },
      createdAt: expect.any(String),
    });
    expect(new Date(receipt.createdAt).toISOString()).toBe(receipt.createdAt);
    const saved = await product();
    expect(saved.stock).toBe(13);
    expect(saved.purchasePrice?.toString()).toBe('12.5');
    expect(saved.price.toString()).toBe('49.9');
    expect(await prisma.stockReceipt.count()).toBe(1);
  });

  it('normalizes omitted, null, and blank receipt metadata and canonical money for idempotent replay', async () => {
    const key = randomUUID();
    const created = receiptDto(
      await receive(milkId, { quantity: 1, unitCost: '12.5' }, key).expect(201),
    );
    expect(created.supplier).toBeNull();
    expect(created.note).toBeNull();
    await receive(
      milkId,
      { quantity: 1, unitCost: '12.50', supplier: '  ', note: null },
      key.toUpperCase(),
    )
      .expect(201)
      .expect(created);
    expect(await prisma.stockReceipt.count()).toBe(1);
    expect((await product()).stock).toBe(11);
  });

  it('strictly validates receipt quantities, decimal costs, optional text, and idempotency keys', async () => {
    const valid = { quantity: 1, unitCost: '1.00' };
    const invalid: unknown[] = [
      {},
      null,
      [],
      { quantity: 1 },
      { unitCost: '1.00' },
      { ...valid, quantity: 0 },
      { ...valid, quantity: -1 },
      { ...valid, quantity: 1.5 },
      { ...valid, quantity: '1' },
      { ...valid, quantity: 2_147_483_648 },
      { ...valid, unitCost: 1 },
      { ...valid, unitCost: '-1' },
      { ...valid, unitCost: '1.234' },
      { ...valid, unitCost: '1e2' },
      { ...valid, unitCost: '1,20' },
      { ...valid, unitCost: '100000000' },
      { ...valid, unitCost: ' 1.00 ' },
      { ...valid, supplier: 'a'.repeat(151) },
      { ...valid, supplier: 'İlk\nTedarikçi' },
      { ...valid, supplier: 123 },
      { ...valid, note: 'a'.repeat(501) },
      { ...valid, note: 'Kötü\u0000not' },
      { ...valid, stockAfter: 999 },
      { ...valid, createdById: customerId },
      { ...valid, productId: yogurtId },
      { ...valid, totalCost: '0.01' },
    ];
    for (const body of invalid) await receive(milkId, body).expect(400);
    for (const key of [
      null,
      '',
      'invalid',
      '00000000-0000-1000-8000-000000000000',
    ])
      await receive(milkId, valid, key).expect(400);
    expect(await prisma.stockReceipt.count()).toBe(0);
    expect((await product()).stock).toBe(10);
    expect((await product()).purchasePrice?.toString()).toBe('31.25');
  });

  it('supports zero cost and exact large receipt totals without floating point loss', async () => {
    const free = receiptDto(
      await receive(yogurtId, { quantity: 1, unitCost: '0' }).expect(201),
    );
    expect(free.unitCost).toBe('0.00');
    expect(free.totalCost).toBe('0.00');
    expect((await product(yogurtId)).purchasePrice?.toString()).toBe('0');
    await prisma.product.update({ where: { id: milkId }, data: { stock: 0 } });
    const huge = receiptDto(
      await receive(milkId, {
        quantity: 2_147_483_647,
        unitCost: '99999999.99',
      }).expect(201),
    );
    expect(huge.unitCost).toBe('99999999.99');
    expect(huge.totalCost).toBe('214748364678525163.53');
    expect(huge.stockBefore).toBe(0);
    expect(huge.stockAfter).toBe(2_147_483_647);
    expect((await product()).stock).toBe(2_147_483_647);
  });

  it('rejects stock overflow atomically and allows the same key after the stock problem is corrected', async () => {
    const key = randomUUID();
    const payload = { quantity: 2, unitCost: '99.99' };
    await prisma.product.update({
      where: { id: milkId },
      data: { stock: 2_147_483_646 },
    });
    await receive(milkId, payload, key).expect(409);
    expect(await prisma.stockReceipt.count()).toBe(0);
    expect((await product()).stock).toBe(2_147_483_646);
    expect((await product()).purchasePrice?.toString()).toBe('31.25');
    await prisma.product.update({ where: { id: milkId }, data: { stock: 10 } });
    await receive(milkId, payload, key).expect(201);
    expect((await product()).stock).toBe(12);
    expect((await product()).purchasePrice?.toString()).toBe('99.99');
    expect(await prisma.stockReceipt.count()).toBe(1);
  });

  it('returns an old receipt snapshot on replay after newer receipts and checkout without changing current stock or cost', async () => {
    const key = randomUUID();
    const first = receiptDto(
      await receive(milkId, { quantity: 3, unitCost: '12.50' }, key).expect(
        201,
      ),
    );
    await customerOrder(2).expect(201);
    await receive(milkId, { quantity: 1, unitCost: '20.00' }).expect(201);
    await receive(milkId, { quantity: 3, unitCost: '12.5' }, key)
      .expect(201)
      .expect(first);
    expect((await product()).stock).toBe(12);
    expect((await product()).purchasePrice?.toString()).toBe('20');
    expect(await prisma.stockReceipt.count()).toBe(2);
  });

  it('rejects reuse of an admin receipt key with a different product or payload', async () => {
    const key = randomUUID();
    const valid = { quantity: 3, unitCost: '12.50' };
    await receive(milkId, valid, key).expect(201);
    for (const payload of [
      { ...valid, quantity: 4 },
      { ...valid, unitCost: '13.00' },
      { ...valid, supplier: 'Farklı' },
      { ...valid, note: 'Farklı not' },
    ]) {
      await receive(milkId, payload, key).expect(409);
    }
    await receive(yogurtId, valid, key).expect(409);
    expect(await prisma.stockReceipt.count()).toBe(1);
    expect((await product()).stock).toBe(13);
    expect((await product(yogurtId)).stock).toBe(5);
  });

  it('scopes receipt keys to the admin actor and handles simultaneous same-key retries only once', async () => {
    const key = randomUUID();
    const payload = { quantity: 3, unitCost: '12.50' };
    const responses = await Promise.all([
      receive(milkId, payload, key),
      receive(milkId, payload, key),
    ]);
    expect(responses.map((response) => response.status)).toEqual([201, 201]);
    expect(responses[0].body).toEqual(responses[1].body);
    expect(await prisma.stockReceipt.count()).toBe(1);
    expect((await product()).stock).toBe(13);
    const other = receiptDto(
      await receive(milkId, payload, key, otherAdminCookie).expect(201),
    );
    expect(other.createdBy.id).toBe(otherAdminId);
    expect(await prisma.stockReceipt.count()).toBe(2);
    expect((await product()).stock).toBe(16);
  });

  it('serializes independent receipts without losing stock increments or the last unit cost', async () => {
    const responses = await Promise.all([
      receive(
        milkId,
        { quantity: 3, unitCost: '12.50' },
        randomUUID(),
        adminCookie,
      ),
      receive(
        milkId,
        { quantity: 5, unitCost: '20.00' },
        randomUUID(),
        otherAdminCookie,
      ),
    ]);
    expect(responses.map((response) => response.status)).toEqual([201, 201]);
    const receipts = responses.map(receiptDto);
    const last = receipts.find((receipt) => receipt.stockAfter === 18);
    expect(last).toBeDefined();
    expect((await product()).stock).toBe(18);
    expect((await product()).purchasePrice?.toFixed(2)).toBe(last?.unitCost);
    expect(await prisma.stockReceipt.count()).toBe(2);
  });

  it('does not lose inventory updates when a real stock receipt races customer checkout', async () => {
    const [received, ordered] = await Promise.all([
      receive(milkId, { quantity: 3, unitCost: '42.00' }),
      customerOrder(4),
    ]);
    expect(received.status).toBe(201);
    expect(ordered.status).toBe(201);
    expect((await product()).stock).toBe(9);
    expect((await product()).purchasePrice?.toString()).toBe('42');
    expect(await prisma.stockReceipt.count()).toBe(1);
    expect(await prisma.order.count()).toBe(1);
  });

  it('captures checkout purchase cost privately and preserves it after new stock costs or sale prices change', async () => {
    const ordered = await customerOrder(2).expect(201);
    const orderId = (ordered.body as { id: string }).id;
    await receive(milkId, { quantity: 3, unitCost: '45.00' }).expect(201);
    await write('patch', `/admin/products/${milkId}`, {
      price: '99.90',
    }).expect(200);
    const item = await prisma.orderItem.findFirstOrThrow({
      where: { orderId },
    });
    expect(item.unitCost?.toString()).toBe('31.25');
    expect(item.unitPrice.toString()).toBe('49.9');
    const details = await request(app.getHttpServer())
      .get(`/orders/${orderId}`)
      .set('Cookie', customerCookie)
      .expect(200);
    const visibleItems = (details.body as { items: Record<string, unknown>[] })
      .items;
    expect(visibleItems[0]).not.toHaveProperty('unitCost');
    expect(visibleItems[0]).not.toHaveProperty('purchasePrice');
    const history = await request(app.getHttpServer())
      .get('/orders')
      .set('Cookie', customerCookie)
      .expect(200);
    expect(
      (history.body as Array<{ items: Record<string, unknown>[] }>)[0].items[0],
    ).not.toHaveProperty('unitCost');
  });

  it('keeps an unknown historical order cost null after the first known stock cost arrives', async () => {
    await write('patch', `/admin/products/${milkId}`, {
      purchasePrice: null,
    }).expect(200);
    const ordered = await customerOrder(1).expect(201);
    const orderId = (ordered.body as { id: string }).id;
    await receive(milkId, { quantity: 3, unitCost: '45.00' }).expect(201);
    const item = await prisma.orderItem.findFirstOrThrow({
      where: { orderId },
    });
    expect(item.unitCost).toBeNull();
    expect((await product()).purchasePrice?.toString()).toBe('45');
    const details = await request(app.getHttpServer())
      .get(`/orders/${orderId}`)
      .set('Cookie', customerCookie)
      .expect(200);
    expect(
      (details.body as { items: Record<string, unknown>[] }).items[0],
    ).not.toHaveProperty('unitCost');
  });

  it('keeps product and actor names as historical receipt snapshots, including a deleted actor', async () => {
    const created = receiptDto(await receive().expect(201));
    await write('patch', `/admin/products/${milkId}`, {
      name: 'Yeni katalog adı',
    }).expect(200);
    await prisma.user.update({
      where: { id: adminId },
      data: { name: 'Yeni yönetici adı' },
    });
    let history = await request(app.getHttpServer())
      .get('/admin/stock-receipts')
      .set('Cookie', otherAdminCookie)
      .expect(200);
    expect(history.body).toEqual([created]);
    await prisma.user.delete({ where: { id: adminId } });
    history = await request(app.getHttpServer())
      .get('/admin/stock-receipts')
      .set('Cookie', otherAdminCookie)
      .expect(200);
    expect(history.body).toEqual([
      { ...created, createdBy: { id: null, name: 'Katalog Yönetici A' } },
    ]);
    expect(await prisma.stockReceipt.count()).toBe(1);
  });

  it('lists real receipt history separately from demo data and filters to one product', async () => {
    await request(app.getHttpServer())
      .get('/admin/stock-receipts')
      .set('Cookie', adminCookie)
      .expect(200)
      .expect([]);
    const milk = receiptDto(await receive(milkId).expect(201));
    const yogurt = receiptDto(await receive(yogurtId).expect(201));
    await request(app.getHttpServer())
      .get(`/admin/stock-receipts?productId=${milkId}`)
      .set('Cookie', adminCookie)
      .expect(200)
      .expect('Cache-Control', 'no-store')
      .expect([milk]);
    await request(app.getHttpServer())
      .get(`/admin/stock-receipts?productId=${yogurtId}`)
      .set('Cookie', adminCookie)
      .expect(200)
      .expect([yogurt]);
    await request(app.getHttpServer())
      .get('/admin/reports/demo')
      .set('Cookie', adminCookie)
      .expect(200);
    expect(await prisma.stockReceipt.count()).toBe(2);
    const listing = await request(app.getHttpServer())
      .get('/admin/stock-receipts')
      .set('Cookie', adminCookie)
      .expect(200);
    expect(listing.body).toEqual(expect.arrayContaining([milk, yogurt]));
    for (const receipt of listing.body as Record<string, unknown>[]) {
      expect(receipt).not.toHaveProperty('requestHash');
      expect(receipt).not.toHaveProperty('idempotencyKey');
      expect(receipt).not.toHaveProperty('createdById');
    }
  });

  it('returns only the newest one hundred stock receipt records', async () => {
    const oldest = receiptDto(
      await receive(milkId, { quantity: 1, unitCost: '1.00' }).expect(201),
    );
    await prisma.stockReceipt.update({
      where: { id: oldest.id },
      data: { createdAt: new Date('2000-01-01T00:00:00.000Z') },
    });
    for (let index = 0; index < 100; index += 1) {
      await receive(milkId, { quantity: 1, unitCost: '1.00' }).expect(201);
    }
    const response = await request(app.getHttpServer())
      .get('/admin/stock-receipts')
      .set('Cookie', adminCookie)
      .expect(200);
    const receipts = response.body as StockReceipt[];
    expect(receipts).toHaveLength(100);
    expect(receipts.some((receipt) => receipt.id === oldest.id)).toBe(false);
    expect(
      receipts.every(
        (receipt, index) =>
          index === 0 ||
          new Date(receipt.createdAt).getTime() <=
            new Date(receipts[index - 1].createdAt).getTime(),
      ),
    ).toBe(true);
  });

  it('preserves receipt product links with a restrictive database foreign key', async () => {
    await receive().expect(201);
    await expect(
      prisma.product.delete({ where: { id: milkId } }),
    ).rejects.toThrow();
    expect(
      await prisma.product.findUnique({ where: { id: milkId } }),
    ).not.toBeNull();
    expect(await prisma.stockReceipt.count()).toBe(1);
  });

  it('receives stock for inactive products without silently activating them', async () => {
    await prisma.product.update({
      where: { id: milkId },
      data: { isActive: false },
    });
    await receive().expect(201);
    const saved = await product();
    expect(saved.stock).toBe(13);
    expect(saved.isActive).toBe(false);
  });

  it('never exposes receipt costs or purchase prices through public product routes', async () => {
    await receive().expect(201);
    for (const path of ['/products', '/products/admin-catalog-milk']) {
      const response = await request(app.getHttpServer()).get(path).expect(200);
      const products = Array.isArray(response.body)
        ? (response.body as Record<string, unknown>[])
        : [response.body as Record<string, unknown>];
      for (const visible of products) {
        expect(visible).not.toHaveProperty('purchasePrice');
        expect(visible).not.toHaveProperty('unitCost');
        expect(visible).not.toHaveProperty('stockReceipts');
      }
    }
  });

  it('rechecks active admin status before catalog or inventory mutation', async () => {
    await prisma.user.update({
      where: { id: adminId },
      data: { role: 'CUSTOMER' },
    });
    await receive().expect(403);
    await write('patch', `/admin/products/${milkId}`, {
      price: '59.90',
    }).expect(403);
    await prisma.user.update({
      where: { id: otherAdminId },
      data: { isActive: false },
    });
    await write(
      'post',
      '/admin/categories',
      { name: 'Yetkisiz', slug: 'unauthorized' },
      otherAdminCookie,
    ).expect(401);
    expect(await prisma.stockReceipt.count()).toBe(0);
    expect((await product()).stock).toBe(10);
  });

  it('blocks cross-site product, category, and stock mutations without changing stored data', async () => {
    const beforeProducts = await prisma.product.findMany({
      orderBy: { id: 'asc' },
    });
    const beforeCategories = await prisma.category.findMany({
      orderBy: { id: 'asc' },
    });
    const routes = [
      ['post', '/admin/products', productInput()],
      ['patch', `/admin/products/${milkId}`, { name: 'Yetkisiz' }],
      ['post', '/admin/categories', { name: 'Yetkisiz', slug: 'unauthorized' }],
      ['patch', `/admin/categories/${categoryId}`, { name: 'Yetkisiz' }],
      ['delete', `/admin/categories/${categoryId}`, {}],
      [
        'post',
        `/admin/products/${milkId}/stock-receipts`,
        { quantity: 1, unitCost: '1.00' },
      ],
    ] as const;
    for (const [method, path, body] of routes) {
      await request(app.getHttpServer())
        [method](path)
        .set('Cookie', adminCookie)
        .set('Origin', 'https://evil.example')
        .set('Sec-Fetch-Site', 'cross-site')
        .set('Idempotency-Key', randomUUID())
        .send(body)
        .expect(403);
    }
    expect(await prisma.product.findMany({ orderBy: { id: 'asc' } })).toEqual(
      beforeProducts,
    );
    expect(await prisma.category.findMany({ orderBy: { id: 'asc' } })).toEqual(
      beforeCategories,
    );
    expect(await prisma.stockReceipt.count()).toBe(0);
  });

  afterEach(async () => {
    try {
      if (prisma) await cleanTestData();
    } finally {
      await app?.close();
    }
  });
});
