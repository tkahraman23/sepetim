import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
  PayloadTooLargeException,
  UnauthorizedException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import {
  mkdtemp,
  readFile,
  readdir,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import type { PrismaService } from '../prisma/prisma.service.js';
import { ProductImagesService } from './product-images.service.js';

let root: string;
const queryRaw = vi.fn();
const update = vi.fn();
const transaction = vi.fn();
let service: ProductImagesService;

function image(buffer: Buffer, mimetype = 'image/png') {
  return { buffer, size: buffer.length, mimetype };
}
async function source(
  format: 'png' | 'jpeg' | 'webp' = 'png',
  width = 24,
  height = 16,
) {
  return sharp({
    create: { width, height, channels: 3, background: '#6932b8' },
  })
    .toFormat(format)
    .toBuffer();
}
function filename(url: string) {
  return url.slice('/api/media/products/'.length);
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'sepetim-product-images-'));
  vi.stubEnv('PRODUCT_UPLOAD_DIR', root);
  queryRaw
    .mockReset()
    .mockImplementation(async (query: TemplateStringsArray) =>
      query.join('').includes('FROM "users"')
        ? [{ role: 'ADMIN', isActive: true }]
        : [{ id: 7 }],
    );
  update
    .mockReset()
    .mockImplementation(
      async (input: { data: { imageUrl: string | null } }) => ({
        id: 7,
        name: 'Süt',
        slug: 'sut',
        description: null,
        imageUrl: input.data.imageUrl,
        price: '49.9',
        purchasePrice: null,
        stock: 4,
        isActive: true,
        category: { id: 1, name: 'Süt Ürünleri', slug: 'sut-urunleri' },
      }),
    );
  const tx = { $queryRaw: queryRaw, product: { update } };
  transaction
    .mockReset()
    .mockImplementation(async (run: (value: typeof tx) => Promise<unknown>) =>
      run(tx),
    );
  service = new ProductImagesService({
    $transaction: transaction,
  } as unknown as PrismaService);
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true });
});

it.each(['png', 'jpeg', 'webp'] as const)(
  'decodes genuine %s and stores only a new UUID WebP',
  async (format) => {
    const buffer = await source(format);
    const product = await service.upload(
      1,
      7,
      image(buffer, 'image/' + format),
    );
    expect(product.imageUrl).toMatch(
      /^\/api\/media\/products\/[0-9a-f-]{36}\.webp$/u,
    );
    const name = filename(product.imageUrl!);
    const metadata = await sharp(await readFile(join(root, name))).metadata();
    expect(metadata.format).toBe('webp');
    expect(metadata.width).toBe(24);
    expect(metadata.height).toBe(16);
    expect(product.price).toBe('49.9');
    expect(queryRaw).toHaveBeenCalledTimes(2);
  },
);

it('fits inside 1600 pixels without enlargement and strips orientation/EXIF', async () => {
  const large = await service.upload(
    1,
    7,
    image(await source('png', 2000, 1000)),
  );
  const resized = await sharp(
    await readFile(join(root, filename(large.imageUrl!))),
  ).metadata();
  expect([resized.width, resized.height]).toEqual([1600, 800]);
  const oriented = await sharp(await source('jpeg', 24, 16))
    .withMetadata({ orientation: 6 })
    .withExif({ IFD0: { Artist: 'Private location metadata' } })
    .jpeg()
    .toBuffer();
  const product = await service.upload(1, 7, image(oriented, 'image/jpeg'));
  const metadata = await sharp(
    await readFile(join(root, filename(product.imageUrl!))),
  ).metadata();
  expect([metadata.width, metadata.height]).toEqual([16, 24]);
  expect(metadata.exif).toBeUndefined();
  expect(metadata.icc).toBeUndefined();
  expect(metadata.orientation).toBeUndefined();
});

it('rejects missing, SVG, wrong declared MIME, corrupt data and unknown formats before attaching', async () => {
  await expect(service.upload(1, 7, undefined)).rejects.toThrow(
    BadRequestException,
  );
  await expect(
    service.upload(
      1,
      7,
      image(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>')),
    ),
  ).rejects.toThrow(BadRequestException);
  await expect(
    service.upload(1, 7, image(await source('png'), 'image/jpeg')),
  ).rejects.toThrow(BadRequestException);
  await expect(
    service.upload(1, 7, image(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))),
  ).rejects.toThrow(BadRequestException);
  await expect(
    service.upload(1, 7, image(Buffer.from('GIF89a'), 'image/gif')),
  ).rejects.toThrow(BadRequestException);
  expect(update).not.toHaveBeenCalled();
  expect(await readdir(root)).toEqual([]);
});

it('rejects input over 5 MiB without decoding and images over 16 megapixels', async () => {
  await expect(
    service.upload(1, 7, image(Buffer.alloc(5 * 1024 * 1024 + 1))),
  ).rejects.toThrow(PayloadTooLargeException);
  const oversized = await source('png', 4001, 4000);
  await expect(service.upload(1, 7, image(oversized))).rejects.toThrow(
    BadRequestException,
  );
  expect(update).not.toHaveBeenCalled();
});

it('rejects a genuine multi-frame animated WebP', async () => {
  const gif = Buffer.from(
    '47494638396101000100800000000000ffffff21ff0b4e45545343415045322e30030100000021f90400010000002c000000000100010000020244010021f90400010000002c00000000010001000002024c01003b',
    'hex',
  );
  const animated = await sharp(gif, { animated: true })
    .webp({ loop: 0, delay: [100, 100] })
    .toBuffer();
  expect((await sharp(animated, { animated: true }).metadata()).pages).toBe(2);
  await expect(
    service.upload(1, 7, image(animated, 'image/webp')),
  ).rejects.toThrow(BadRequestException);
  expect(update).not.toHaveBeenCalled();
});

it('rejects an APNG animation control chunk before accepting a static first frame', async () => {
  const png = await source();
  const animated = Buffer.concat([
    png.subarray(0, 33),
    Buffer.from([
      0, 0, 0, 8, 97, 99, 84, 76, 0, 0, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0,
    ]),
    png.subarray(33),
  ]);
  await expect(service.upload(1, 7, image(animated))).rejects.toThrow(
    BadRequestException,
  );
});

it('removes only its newly created image when the database update fails', async () => {
  update.mockRejectedValueOnce(new Error('Database write failed'));
  await expect(service.upload(1, 7, image(await source()))).rejects.toThrow(
    'Database write failed',
  );
  expect(await readdir(root)).toEqual([]);
});

it('rechecks admin activation/role and product existence under the transaction locks', async () => {
  queryRaw.mockResolvedValueOnce([]);
  await expect(service.upload(1, 7, image(await source()))).rejects.toThrow(
    UnauthorizedException,
  );
  queryRaw.mockResolvedValueOnce([{ role: 'CUSTOMER', isActive: true }]);
  await expect(service.upload(1, 7, image(await source()))).rejects.toThrow(
    ForbiddenException,
  );
  queryRaw
    .mockResolvedValueOnce([{ role: 'ADMIN', isActive: true }])
    .mockResolvedValueOnce([]);
  await expect(service.upload(1, 7, image(await source()))).rejects.toThrow(
    NotFoundException,
  );
  expect(await readdir(root)).toEqual([]);
});

it('retains immutable old images on replacement and removal', async () => {
  const first = await service.upload(1, 7, image(await source()));
  const second = await service.upload(1, 7, image(await source()));
  expect(first.imageUrl).not.toBe(second.imageUrl);
  await service.remove(1, 7);
  expect(update).toHaveBeenLastCalledWith({
    where: { id: 7 },
    data: { imageUrl: null },
  });
  expect((await readdir(root)).length).toBe(2);
});

it('streams a valid saved image while rejecting traversal, missing files and symlinks', async () => {
  const product = await service.upload(1, 7, image(await source()));
  const streamed = await service.getImage(filename(product.imageUrl!));
  expect(streamed.getHeaders().type).toBe('image/webp');
  const chunks: Buffer[] = [];
  for await (const chunk of streamed.getStream())
    chunks.push(Buffer.from(chunk));
  expect((await sharp(Buffer.concat(chunks)).metadata()).format).toBe('webp');
  for (const path of ['../private.txt', 'image.png', randomUUID() + '.webp']) {
    await expect(service.getImage(path)).rejects.toThrow(NotFoundException);
  }
  await writeFile(join(root, 'private.txt'), 'Private contents');
  const link = randomUUID() + '.webp';
  await symlink(join(root, 'private.txt'), join(root, link));
  await expect(service.getImage(link)).rejects.toThrow(NotFoundException);
});
