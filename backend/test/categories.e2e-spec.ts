import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { PrismaService } from '../src/prisma/prisma.service.js';

describe('Categories (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;

  beforeEach(async () => {
    const moduleFixture = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    await app.init();

    prisma = app.get<PrismaService>(PrismaService);

    await prisma.product.deleteMany();
    await prisma.category.deleteMany();
  });

  it('/categories (GET) - returns an empty list when there are no categories', async () => {
    await request(app.getHttpServer())
      .get('/categories')
      .expect(200)
      .expect([]);
  });

  it('/categories (GET) - lists categories by id, including empty categories', async () => {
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

    await request(app.getHttpServer())
      .get('/categories')
      .expect(200)
      .expect([
        {
          id: dairy.id,
          name: 'Süt Ürünleri',
          slug: 'sut-urunleri',
        },
        {
          id: produce.id,
          name: 'Meyve ve Sebze',
          slug: 'meyve-ve-sebze',
        },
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
