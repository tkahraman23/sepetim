import { createHash, randomBytes, randomUUID } from 'node:crypto';
import {
  mkdtemp,
  mkdir,
  readdir,
  realpath,
  rm,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import sharp from 'sharp';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { configureApplication } from '../src/configure-app.js';
import { PrismaService } from '../src/prisma/prisma.service.js';

const origin = 'http://localhost:5173';
const temporaryPrefix = 'sepetim-admin-images-e2e-';
const imageUrlPattern =
  /^\/api\/media\/products\/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.webp$/u;
const privateMarker = 'Image E2E private marker outside the upload folder.';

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

function mediaPath(imageUrl: string | null): string {
  expect(imageUrl).toMatch(imageUrlPattern);
  return imageUrl!.slice('/api'.length);
}

describe('Admin product images and public media (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let adminId: number;
  let adminCookie: string;
  let customerCookie: string;
  let productId: number;
  let ownedRoot: string;
  let uploadDirectory: string;
  let previousUploadDirectory: string | undefined;
  let png: Buffer;
  let jpegWithExif: Buffer;
  let webp: Buffer;
  let largePixelPng: Buffer;
  let animatedWebp: Buffer;

  async function cleanTestData() {
    await prisma.order.deleteMany();
    await prisma.stockReceipt.deleteMany();
    await prisma.address.deleteMany();
    await prisma.authSession.deleteMany();
    await prisma.user.deleteMany();
    await prisma.product.deleteMany();
    await prisma.category.deleteMany();
  }

  async function removeOwnedFolder() {
    if (!ownedRoot) return;
    const [actual, temporaryRoot] = await Promise.all([
      realpath(ownedRoot),
      realpath(tmpdir()),
    ]);
    if (
      actual !== resolve(ownedRoot) ||
      dirname(actual) !== temporaryRoot ||
      !basename(actual).startsWith(temporaryPrefix)
    ) {
      throw new Error('Refusing to remove an unverified image test directory.');
    }
    await rm(actual, { recursive: true, force: true });
  }

  async function session(label: string, role: 'ADMIN' | 'CUSTOMER') {
    const user = await prisma.user.create({
      data: {
        name: `Görsel testi ${label}`,
        email: `${label}@admin-images-test.invalid`,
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

  function upload(
    content = png,
    contentType = 'image/png',
    filename = 'private-original-product.png',
    id: number | string = productId,
    accountCookie = adminCookie,
  ) {
    return request(app.getHttpServer())
      .post(`/admin/products/${id}/image`)
      .set('Origin', origin)
      .set('Cookie', accountCookie)
      .attach('image', content, { filename, contentType });
  }

  function remove(
    id: number | string = productId,
    accountCookie = adminCookie,
  ) {
    return request(app.getHttpServer())
      .delete(`/admin/products/${id}/image`)
      .set('Origin', origin)
      .set('Cookie', accountCookie);
  }

  async function files() {
    return readdir(uploadDirectory);
  }

  beforeAll(async () => {
    png = await sharp({
      create: {
        width: 32,
        height: 24,
        channels: 4,
        background: { r: 80, g: 40, b: 180, alpha: 0.7 },
      },
    })
      .png()
      .toBuffer();
    jpegWithExif = await sharp({
      create: { width: 2400, height: 1200, channels: 3, background: '#6035b5' },
    })
      .withMetadata({ orientation: 6 })
      .jpeg()
      .toBuffer();
    webp = await sharp(png).webp().toBuffer();
    largePixelPng = await sharp({
      create: { width: 5000, height: 4000, channels: 3, background: '#6035b5' },
    })
      .png()
      .toBuffer();
    const firstFrame = Buffer.from([
      255, 0, 0, 255, 0, 0, 255, 0, 0, 255, 0, 0,
    ]);
    const secondFrame = Buffer.from([
      0, 255, 0, 0, 255, 0, 0, 255, 0, 0, 255, 0,
    ]);
    animatedWebp = await sharp(Buffer.concat([firstFrame, secondFrame]), {
      raw: { width: 2, height: 4, channels: 3, pageHeight: 2 },
    })
      .webp({ loop: 0, delay: [100, 100] })
      .toBuffer();
    expect(
      (await sharp(animatedWebp, { animated: true }).metadata()).pages,
    ).toBe(2);
    expect((await sharp(jpegWithExif).metadata()).exif).toBeDefined();
  });

  beforeEach(async () => {
    previousUploadDirectory = process.env.PRODUCT_UPLOAD_DIR;
    if (new URL(process.env.DATABASE_URL ?? '').pathname !== '/sepetim_test') {
      throw new Error('Admin image tests may only use sepetim_test.');
    }
    ownedRoot = await mkdtemp(join(tmpdir(), temporaryPrefix));
    uploadDirectory = join(ownedRoot, 'products');
    await mkdir(uploadDirectory);
    await writeFile(join(ownedRoot, 'private-marker.txt'), privateMarker);
    process.env.PRODUCT_UPLOAD_DIR = uploadDirectory;
    const moduleFixture = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication();
    configureApplication(app);
    await app.init();
    prisma = app.get<PrismaService>(PrismaService);
    await cleanTestData();
    const admin = await session('admin', 'ADMIN');
    adminId = admin.id;
    adminCookie = admin.cookie;
    customerCookie = (await session('customer', 'CUSTOMER')).cookie;
    const category = await prisma.category.create({
      data: { name: 'Görsel test ürünleri', slug: 'admin-images-category' },
    });
    productId = (
      await prisma.product.create({
        data: {
          name: 'Görsel Test Sütü',
          slug: 'admin-images-milk',
          description: 'Ürün açıklaması',
          price: '49.90',
          purchasePrice: '31.25',
          stock: 10,
          categoryId: category.id,
        },
      })
    ).id;
  });

  it('requires an admin session for upload and removal and prevents private response caching', async () => {
    await request(app.getHttpServer())
      .post(`/admin/products/${productId}/image`)
      .set('Origin', origin)
      .attach('image', png, { filename: 'image.png', contentType: 'image/png' })
      .expect(401)
      .expect('Cache-Control', 'no-store');
    await request(app.getHttpServer())
      .delete(`/admin/products/${productId}/image`)
      .set('Origin', origin)
      .expect(401);
    await upload(png, 'image/png', 'image.png', productId, customerCookie)
      .expect(403)
      .expect('Cache-Control', 'no-store');
    await remove(productId, customerCookie).expect(403);
    expect(await files()).toEqual([]);
    expect(
      (await prisma.product.findUniqueOrThrow({ where: { id: productId } }))
        .imageUrl,
    ).toBeNull();
  });

  it('converts PNG into a generated WebP path and serves it publicly without original filenames or cost fields', async () => {
    const uploaded = (
      await upload(png, 'image/png', '../../private-original-product.png')
        .expect(201)
        .expect('Cache-Control', 'no-store')
    ).body as AdminProduct;
    expect(uploaded.imageUrl).toMatch(imageUrlPattern);
    expect(uploaded).toMatchObject({
      id: productId,
      name: 'Görsel Test Sütü',
      stock: 10,
      price: '49.9',
      purchasePrice: '31.25',
    });
    expect(JSON.stringify(uploaded)).not.toContain('private-original-product');
    const response = await request(app.getHttpServer())
      .get(mediaPath(uploaded.imageUrl))
      .expect(200)
      .expect('Content-Type', /image\/webp/u)
      .expect('X-Content-Type-Options', 'nosniff');
    expect(response.headers['cache-control']).toMatch(/immutable/u);
    expect(response.headers['set-cookie']).toBeUndefined();
    expect(JSON.stringify(response.headers)).not.toContain(
      'private-original-product',
    );
    expect(Buffer.isBuffer(response.body)).toBe(true);
    const metadata = await sharp(response.body as Buffer).metadata();
    expect(metadata.format).toBe('webp');
    expect(metadata.width).toBe(32);
    expect(metadata.height).toBe(24);
    expect(metadata.exif).toBeUndefined();
    expect(await files()).toEqual([basename(uploaded.imageUrl!)]);
    const publicProduct = await request(app.getHttpServer())
      .get('/products/admin-images-milk')
      .expect(200);
    expect(publicProduct.body.imageUrl).toBe(uploaded.imageUrl);
    expect(publicProduct.body).not.toHaveProperty('purchasePrice');
    expect(publicProduct.body).not.toHaveProperty('unitCost');
  });

  it('accepts JPEG, applies image orientation, resizes to at most 1600 pixels, and strips EXIF', async () => {
    const uploaded = (
      await upload(
        jpegWithExif,
        'image/jpeg',
        'private-camera-original.jpg',
      ).expect(201)
    ).body as AdminProduct;
    const response = await request(app.getHttpServer())
      .get(mediaPath(uploaded.imageUrl))
      .expect(200);
    const metadata = await sharp(response.body as Buffer).metadata();
    expect(metadata.format).toBe('webp');
    expect(metadata.width).toBeGreaterThan(0);
    expect(metadata.height).toBeGreaterThan(0);
    expect(metadata.width).toBeLessThanOrEqual(1600);
    expect(metadata.height).toBeLessThanOrEqual(1600);
    expect(metadata.height).toBeGreaterThan(metadata.width!);
    expect(metadata.exif).toBeUndefined();
    expect(metadata.orientation).toBeUndefined();
  });

  it('accepts a static WebP image for an inactive product without changing activation or stock', async () => {
    await prisma.product.update({
      where: { id: productId },
      data: { isActive: false },
    });
    const uploaded = (
      await upload(webp, 'image/webp', 'image.webp').expect(201)
    ).body as AdminProduct;
    expect(uploaded.isActive).toBe(false);
    expect(uploaded.stock).toBe(10);
    const response = await request(app.getHttpServer())
      .get(mediaPath(uploaded.imageUrl))
      .expect(200);
    expect((await sharp(response.body as Buffer).metadata()).format).toBe(
      'webp',
    );
  });

  it('replaces product images with new immutable URLs', async () => {
    const first = (await upload().expect(201)).body as AdminProduct;
    const second = (
      await upload(webp, 'image/webp', 'replacement.webp').expect(201)
    ).body as AdminProduct;
    expect(second.imageUrl).not.toBe(first.imageUrl);
    expect(second.imageUrl).toMatch(imageUrlPattern);
    const saved = await prisma.product.findUniqueOrThrow({
      where: { id: productId },
    });
    expect(saved.imageUrl).toBe(second.imageUrl);
    await request(app.getHttpServer())
      .get(mediaPath(second.imageUrl))
      .expect(200);
  });

  it('removes the image reference while preserving product metadata, prices, and stock', async () => {
    const uploaded = (await upload().expect(201)).body as AdminProduct;
    await remove().expect(204).expect('Cache-Control', 'no-store');
    const response = await request(app.getHttpServer())
      .get('/admin/products')
      .set('Cookie', adminCookie)
      .expect(200);
    const products = response.body as AdminProduct[];
    expect(products).toEqual([{ ...uploaded, imageUrl: null }]);
    const publicProduct = await request(app.getHttpServer())
      .get('/products/admin-images-milk')
      .expect(200);
    expect(publicProduct.body.imageUrl).toBeNull();
    await remove().expect(204);
  });

  it('rejects invalid or missing product ids without creating orphaned image files', async () => {
    for (const id of ['0', '-1', 'abc', '01', '1.5', '2147483648']) {
      await upload(png, 'image/png', 'image.png', id).expect(400);
      await remove(id).expect(400);
    }
    await upload(png, 'image/png', 'image.png', 2_147_483_647).expect(404);
    await remove(2_147_483_647).expect(404);
    expect(await files()).toEqual([]);
  });

  it('rejects unsupported formats, corrupt input, and mismatched MIME declarations', async () => {
    const invalid = [
      { data: png, mime: 'image/jpeg', filename: 'mismatch.jpg' },
      { data: webp, mime: 'image/png', filename: 'mismatch.png' },
      {
        data: Buffer.from('not an image'),
        mime: 'image/png',
        filename: 'corrupt.png',
      },
      {
        data: Buffer.from(
          '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10"/></svg>',
        ),
        mime: 'image/svg+xml',
        filename: 'vector.svg',
      },
      { data: Buffer.from('GIF89a'), mime: 'image/gif', filename: 'image.gif' },
    ];
    for (const image of invalid)
      await upload(image.data, image.mime, image.filename).expect(400);
    expect(await files()).toEqual([]);
    expect(
      (await prisma.product.findUniqueOrThrow({ where: { id: productId } }))
        .imageUrl,
    ).toBeNull();
  });

  it('requires exactly one image file and rejects wrong fields or extra body fields without orphaned files', async () => {
    await request(app.getHttpServer())
      .post(`/admin/products/${productId}/image`)
      .set('Origin', origin)
      .set('Cookie', adminCookie)
      .send({})
      .expect(400);
    await request(app.getHttpServer())
      .post(`/admin/products/${productId}/image`)
      .set('Origin', origin)
      .set('Cookie', adminCookie)
      .attach('avatar', png, {
        filename: 'image.png',
        contentType: 'image/png',
      })
      .expect(400);
    await request(app.getHttpServer())
      .post(`/admin/products/${productId}/image`)
      .set('Origin', origin)
      .set('Cookie', adminCookie)
      .field('stock', '999')
      .attach('image', png, { filename: 'image.png', contentType: 'image/png' })
      .expect(400);
    await request(app.getHttpServer())
      .post(`/admin/products/${productId}/image`)
      .set('Origin', origin)
      .set('Cookie', adminCookie)
      .attach('image', png, { filename: 'one.png', contentType: 'image/png' })
      .attach('image', png, { filename: 'two.png', contentType: 'image/png' })
      .expect(400);
    expect(await files()).toEqual([]);
    expect(
      (await prisma.product.findUniqueOrThrow({ where: { id: productId } }))
        .stock,
    ).toBe(10);
  });

  it('rejects image files larger than five MiB before writing media files', async () => {
    const tooLarge = Buffer.concat([
      png,
      Buffer.alloc(5 * 1024 * 1024 + 1 - png.length),
    ]);
    await upload(tooLarge).expect(413);
    expect(await files()).toEqual([]);
    expect(
      (await prisma.product.findUniqueOrThrow({ where: { id: productId } }))
        .imageUrl,
    ).toBeNull();
  });

  it('rejects excessive decoded pixel counts even when the compressed PNG is small', async () => {
    expect(largePixelPng.length).toBeLessThan(5 * 1024 * 1024);
    await upload(largePixelPng).expect(400);
    expect(await files()).toEqual([]);
  });

  it('rejects a real animated WebP rather than silently selecting its first frame', async () => {
    expect(
      (await sharp(animatedWebp, { animated: true }).metadata()).pages,
    ).toBe(2);
    await upload(animatedWebp, 'image/webp', 'animated.webp').expect(400);
    expect(await files()).toEqual([]);
  });

  it('does not serve missing files or escape the owned media directory through encoded traversal', async () => {
    const paths = [
      `/media/products/${randomUUID()}.webp`,
      '/media/products/original.png',
      '/media/products/%2e%2e%2fprivate-marker.txt',
      '/media/products/%2e%2e%5cprivate-marker.txt',
      '/media/products/%252e%252e%252fprivate-marker.txt',
    ];
    for (const path of paths) {
      const response = await request(app.getHttpServer()).get(path).expect(404);
      expect(JSON.stringify(response.body)).not.toContain(privateMarker);
      expect(String(response.headers['cache-control'] ?? '')).not.toContain(
        'immutable',
      );
    }
  });

  it('rechecks the current admin role and active account before changing media', async () => {
    await prisma.user.update({
      where: { id: adminId },
      data: { role: 'CUSTOMER' },
    });
    await upload().expect(403);
    await remove().expect(403);
    await prisma.user.update({
      where: { id: adminId },
      data: { role: 'ADMIN', isActive: false },
    });
    await upload().expect(401);
    await remove().expect(401);
    expect(await files()).toEqual([]);
  });

  it('keeps CSRF protection on both image upload and removal without changing stored media', async () => {
    await request(app.getHttpServer())
      .post(`/admin/products/${productId}/image`)
      .set('Cookie', adminCookie)
      .set('Origin', 'https://evil.example')
      .set('Sec-Fetch-Site', 'cross-site')
      .attach('image', png, { filename: 'image.png', contentType: 'image/png' })
      .expect(403);
    const uploaded = (await upload().expect(201)).body as AdminProduct;
    await request(app.getHttpServer())
      .delete(`/admin/products/${productId}/image`)
      .set('Cookie', adminCookie)
      .set('Origin', 'https://evil.example')
      .set('Sec-Fetch-Site', 'cross-site')
      .expect(403);
    expect(
      (await prisma.product.findUniqueOrThrow({ where: { id: productId } }))
        .imageUrl,
    ).toBe(uploaded.imageUrl);
  });

  afterEach(async () => {
    try {
      if (prisma) await cleanTestData();
    } finally {
      try {
        await app?.close();
      } finally {
        if (previousUploadDirectory === undefined)
          delete process.env.PRODUCT_UPLOAD_DIR;
        else process.env.PRODUCT_UPLOAD_DIR = previousUploadDirectory;
        await removeOwnedFolder();
      }
    }
  });
});
