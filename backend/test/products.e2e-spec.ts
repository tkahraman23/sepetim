import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';
import { PrismaService } from './../src/prisma/prisma.service.js';

describe('Products (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;

  beforeEach(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    await app.init();

    prisma = app.get<PrismaService>(PrismaService);

    await prisma.product.deleteMany();
    await prisma.category.deleteMany();
  });

  it('/products (GET) - returns an empty list when there are no products', () => {
    return request(app.getHttpServer()).get('/products').expect(200).expect([]);
  });

  it('/products (GET) - lists an active product with its category', async () => {
    const category = await prisma.category.create({
      data: {
        name: 'Süt Ürünleri',
        slug: 'sut-urunleri',
      },
    });

    const product = await prisma.product.create({
      data: {
        name: 'Test Süt 1 L',
        slug: 'test-sut-1-l',
        price: '49.90',
        stock: 10,
        isActive: true,
        categoryId: category.id,
      },
    });

    await request(app.getHttpServer())
      .get('/products')
      .expect(200)
      .expect([
        {
          id: product.id,
          name: 'Test Süt 1 L',
          slug: 'test-sut-1-l',
          price: '49.9',
          stock: 10,
          imageUrl: null,
          category: {
            id: category.id,
            name: 'Süt Ürünleri',
            slug: 'sut-urunleri',
          },
        },
      ]);
  });

  it('/products (GET) - does not list inactive products', async () => {
    const category = await prisma.category.create({
      data: {
        name: 'Süt Ürünleri',
        slug: 'sut-urunleri',
      },
    });

    await prisma.product.create({
      data: {
        name: 'Pasif Süt 1 L',
        slug: 'pasif-sut-1-l',
        price: '49.90',
        stock: 10,
        isActive: false,
        categoryId: category.id,
      },
    });

    await request(app.getHttpServer()).get('/products').expect(200).expect([]);
  });

  it('/products (GET) - lists an active product with zero stock', async () => {
    const category = await prisma.category.create({
      data: {
        name: 'Süt Ürünleri',
        slug: 'sut-urunleri',
      },
    });

    const product = await prisma.product.create({
      data: {
        name: 'Stoksuz Peynir 500 g',
        slug: 'stoksuz-peynir-500-g',
        price: '149.90',
        stock: 0,
        isActive: true,
        categoryId: category.id,
      },
    });

    const response = await request(app.getHttpServer())
      .get('/products')
      .expect(200);

    expect(response.body).toEqual([
      expect.objectContaining({
        id: product.id,
        stock: 0,
      }),
    ]);
  });

  it('/products (GET) - filters active products by category, including zero stock', async () => {
    const dairy = await prisma.category.create({
      data: {
        name: 'Süt Ürünleri',
        slug: 'sut-urunleri',
      },
    });

    const produce = await prisma.category.create({
      data: {
        name: 'Meyve ve Sebze',
        slug: 'meyve-ve-sebze',
      },
    });

    const visibleProduct = await prisma.product.create({
      data: {
        name: 'Stoksuz Süt',
        slug: 'stoksuz-sut',
        price: '49.90',
        stock: 0,
        isActive: true,
        categoryId: dairy.id,
      },
    });

    await prisma.product.createMany({
      data: [
        {
          name: 'Pasif Yoğurt',
          slug: 'pasif-yogurt',
          price: '89.90',
          stock: 10,
          isActive: false,
          categoryId: dairy.id,
        },
        {
          name: 'Elma',
          slug: 'elma',
          price: '39.90',
          stock: 20,
          isActive: true,
          categoryId: produce.id,
        },
      ],
    });

    const response = await request(app.getHttpServer())
      .get('/products')
      .query({ categoryId: dairy.id })
      .expect(200);

    expect(response.body).toEqual([
      expect.objectContaining({
        id: visibleProduct.id,
        stock: 0,
        category: {
          id: dairy.id,
          name: 'Süt Ürünleri',
          slug: 'sut-urunleri',
        },
      }),
    ]);
  });

  it('/products (GET) - returns an empty list for an unknown category', async () => {
    await request(app.getHttpServer())
      .get('/products')
      .query({ categoryId: 2_147_483_647 })
      .expect(200)
      .expect([]);
  });

  it.each(['abc', '0', '-1', '1.5', '', '2147483648'])(
    '/products (GET) - rejects invalid categoryId "%s"',
    async (categoryId) => {
      await request(app.getHttpServer())
        .get('/products')
        .query({ categoryId })
        .expect(400);
    },
  );

  it('/products/:slug (GET) - returns an active product with its details, including zero stock', async () => {
    const category = await prisma.category.create({
      data: {
        name: 'Süt Ürünleri',
        slug: 'sut-urunleri',
      },
    });

    const product = await prisma.product.create({
      data: {
        name: 'Detay Süt 1 L',
        slug: 'detay-sut-1-l',
        description: 'Pastörize tam yağlı süt.',
        price: '49.90',
        stock: 0,
        isActive: true,
        categoryId: category.id,
      },
    });

    await request(app.getHttpServer())
      .get(`/products/${product.slug}`)
      .expect(200)
      .expect({
        id: product.id,
        name: 'Detay Süt 1 L',
        slug: 'detay-sut-1-l',
        description: 'Pastörize tam yağlı süt.',
        price: '49.9',
        stock: 0,
        imageUrl: null,
        category: {
          id: category.id,
          name: 'Süt Ürünleri',
          slug: 'sut-urunleri',
        },
      });
  });

  it('/products/:slug (GET) - returns 404 for an unknown product', async () => {
    await request(app.getHttpServer())
      .get('/products/olmayan-urun')
      .expect(404);
  });

  it('/products/:slug (GET) - returns 404 for an inactive product', async () => {
    const category = await prisma.category.create({
      data: {
        name: 'Süt Ürünleri',
        slug: 'sut-urunleri',
      },
    });

    const product = await prisma.product.create({
      data: {
        name: 'Pasif Detay Süt',
        slug: 'pasif-detay-sut',
        price: '49.90',
        stock: 10,
        isActive: false,
        categoryId: category.id,
      },
    });

    await request(app.getHttpServer())
      .get(`/products/${product.slug}`)
      .expect(404);
  });

  describe('Product search', () => {
    let dairyId: number;

    beforeEach(async () => {
      const dairy = await prisma.category.create({
        data: { name: 'Süt Ürünleri', slug: 'sut-urunleri' },
      });

      const other = await prisma.category.create({
        data: { name: 'Diğer', slug: 'diger' },
      });

      dairyId = dairy.id;

      await prisma.product.createMany({
        data: [
          {
            name: 'Tam Yağlı Süt',
            slug: 'sut',
            categoryId: dairy.id,
            stock: 0,
          },
          {
            name: 'Badem Sütü',
            slug: 'badem-sutu',
            categoryId: other.id,
          },
          {
            name: 'Yoğurt',
            slug: 'yogurt',
            categoryId: dairy.id,
          },
          {
            name: 'Pasif Süt',
            slug: 'pasif-sut',
            categoryId: dairy.id,
            isActive: false,
          },
          {
            name: '%3 Yağlı',
            slug: 'yuzde',
            categoryId: dairy.id,
          },
          {
            name: 'Özel_Paket',
            slug: 'alt-cizgi',
            categoryId: dairy.id,
          },
          {
            name: 'Paket\\Kutu',
            slug: 'ters-egik',
            categoryId: dairy.id,
          },
        ].map((product) => ({
          price: '49.90',
          stock: 10,
          ...product,
        })),
      });
    });

    it('searches names and combines search with category filtering', async () => {
      const response = await request(app.getHttpServer())
        .get('/products')
        .query({ q: '  SÜT  ' })
        .expect(200);

      expect(response.body).toEqual([
        expect.objectContaining({ slug: 'sut', stock: 0 }),
        expect.objectContaining({ slug: 'badem-sutu' }),
      ]);

      const filtered = await request(app.getHttpServer())
        .get('/products')
        .query({ q: 'SÜT', categoryId: dairyId })
        .expect(200);

      expect(filtered.body).toEqual([
        expect.objectContaining({ slug: 'sut', stock: 0 }),
      ]);
    });

    it.each(['', '   '])(
      'returns all active products for blank search "%s"',
      async (q) => {
        const response = await request(app.getHttpServer())
          .get('/products')
          .query({ q })
          .expect(200);

        expect(response.body).toEqual(
          [
            'sut',
            'badem-sutu',
            'yogurt',
            'yuzde',
            'alt-cizgi',
            'ters-egik',
          ].map((slug) => expect.objectContaining({ slug })),
        );
      },
    );

    it('returns an empty list when nothing matches', async () => {
      await request(app.getHttpServer())
        .get('/products')
        .query({ q: 'bulunmayan' })
        .expect(200)
        .expect([]);
    });

    it('accepts a search of exactly 100 characters', async () => {
      await request(app.getHttpServer())
        .get('/products')
        .query({ q: 'x'.repeat(100) })
        .expect(200)
        .expect([]);
    });

    it('rejects searches longer than 100 characters', async () => {
      await request(app.getHttpServer())
        .get('/products')
        .query({ q: 'x'.repeat(101) })
        .expect(400);
    });

    it('rejects repeated search parameters', async () => {
      await request(app.getHttpServer())
        .get('/products?q=sut&q=yogurt')
        .expect(400);
    });

    it.each([
      ['%', 'yuzde'],
      ['_', 'alt-cizgi'],
      ['\\', 'ters-egik'],
    ])('searches for literal character "%s"', async (q, slug) => {
      const response = await request(app.getHttpServer())
        .get('/products')
        .query({ q })
        .expect(200);

      expect(response.body).toEqual([expect.objectContaining({ slug })]);
    });
  });

  afterEach(async () => {
    try {
      if (prisma) {
        await prisma.product.deleteMany();
        await prisma.category.deleteMany();
      }
    } finally {
      await app?.close();
    }
  });
});
