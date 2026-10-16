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
