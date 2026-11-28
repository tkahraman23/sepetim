import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  PayloadTooLargeException,
  StreamableFile,
  UnauthorizedException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { mkdir, open, unlink } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { adminProductFields } from './admin.service.js';

export type ProductImageUpload = {
  buffer: Buffer;
  mimetype: string;
  size: number;
};

const inputLimit = 5 * 1024 * 1024;
const outputLimit = 2 * 1024 * 1024;
const pixelLimit = 16_000_000;
const filenamePattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.webp$/u;
const defaultDirectory = fileURLToPath(
  new URL('../../uploads/products/', import.meta.url),
);

function directory(): string {
  return resolve(process.env.PRODUCT_UPLOAD_DIR || defaultDirectory);
}

function detectedFormat(data: Buffer): 'png' | 'jpeg' | 'webp' | null {
  if (
    data.length >= 8 &&
    data.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
  )
    return 'png';
  if (data.length >= 3 && data[0] === 255 && data[1] === 216 && data[2] === 255)
    return 'jpeg';
  if (
    data.length >= 12 &&
    data.toString('ascii', 0, 4) === 'RIFF' &&
    data.toString('ascii', 8, 12) === 'WEBP'
  )
    return 'webp';
  return null;
}

function animatedPng(data: Buffer): boolean {
  let offset = 8;
  while (offset + 12 <= data.length) {
    const length = data.readUInt32BE(offset);
    if (length > data.length - offset - 12) return false;
    const type = data.toString('ascii', offset + 4, offset + 8);
    if (type === 'acTL') return true;
    if (type === 'IEND') return false;
    offset += length + 12;
  }
  return false;
}

@Injectable()
export class ProductImagesService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  private async normalize(
    file: ProductImageUpload | undefined,
  ): Promise<Buffer> {
    if (
      !file ||
      !Buffer.isBuffer(file.buffer) ||
      file.buffer.length === 0 ||
      !Number.isSafeInteger(file.size) ||
      file.size !== file.buffer.length
    )
      throw new BadRequestException('Bir ürün görseli seç.');
    if (file.size > inputLimit)
      throw new PayloadTooLargeException('Görsel en fazla 5 MiB olabilir.');
    const format = detectedFormat(file.buffer);
    const accepted: Record<string, string> = {
      'image/png': 'png',
      'image/jpeg': 'jpeg',
      'image/webp': 'webp',
    };
    const declared = accepted[file.mimetype];
    if (!format || declared !== format)
      throw new BadRequestException(
        'Görsel gerçek bir PNG, JPEG veya WebP olmalı.',
      );
    if (format === 'png' && animatedPng(file.buffer))
      throw new BadRequestException(
        'Hareketli veya çok sayfalı görsel yüklenemez.',
      );
    try {
      const image = sharp(file.buffer, {
        limitInputPixels: pixelLimit,
        failOn: 'warning',
        animated: true,
      });
      const metadata = await image.metadata();
      if (
        metadata.format !== format ||
        !metadata.width ||
        !metadata.height ||
        metadata.width * metadata.height > pixelLimit ||
        (metadata.pages ?? 1) !== 1
      )
        throw new Error('Unsupported image dimensions or pages');
      // No keepMetadata/withMetadata: EXIF, location and other input metadata are discarded.
      const encoded = await image
        .rotate()
        .resize({
          width: 1600,
          height: 1600,
          fit: 'inside',
          withoutEnlargement: true,
        })
        .webp({ quality: 85 })
        .timeout({ seconds: 10 })
        .toBuffer();
      if (encoded.length > outputLimit)
        throw new Error('Encoded image too large');
      return encoded;
    } catch {
      throw new BadRequestException(
        'Görsel okunamadı. Tek kareli ve en fazla 16 megapiksel PNG, JPEG veya WebP kullan.',
      );
    }
  }

  private async lockProduct(
    tx: Prisma.TransactionClient,
    userId: number,
    productId: number,
  ): Promise<void> {
    const accounts = await tx.$queryRaw<
      Array<{ role: string; isActive: boolean }>
    >`
      SELECT "role"::text AS "role", "is_active" AS "isActive"
      FROM "users" WHERE "id" = ${userId} FOR UPDATE
    `;
    if (!accounts[0]?.isActive)
      throw new UnauthorizedException('Oturumun geçerli değil.');
    if (accounts[0].role !== 'ADMIN')
      throw new ForbiddenException('Yönetici hesabı gerekli.');
    const products = await tx.$queryRaw<Array<{ id: number }>>`
      SELECT "id" FROM "products" WHERE "id" = ${productId} FOR UPDATE
    `;
    if (products.length === 0) throw new NotFoundException('Ürün bulunamadı.');
  }

  async upload(
    userId: number,
    productId: number,
    file: ProductImageUpload | undefined,
  ) {
    const encoded = await this.normalize(file);
    const filename = randomUUID() + '.webp';
    const path = join(directory(), filename);
    let createdPath: string | null = null;
    let attached = false;
    try {
      const product = await this.prisma.$transaction(
        async (tx) => {
          await this.lockProduct(tx, userId, productId);
          await mkdir(directory(), { recursive: true });
          const handle = await open(path, 'wx', 0o600);
          createdPath = path;
          try {
            await handle.writeFile(encoded);
          } finally {
            await handle.close();
          }
          return tx.product.update({
            where: { id: productId },
            data: { imageUrl: '/api/media/products/' + filename },
            select: adminProductFields,
          });
        },
        { maxWait: 5_000, timeout: 15_000 },
      );
      attached = true;
      return product;
    } finally {
      if (!attached && createdPath) {
        await unlink(createdPath).catch(() => undefined);
      }
    }
  }

  async remove(userId: number, productId: number): Promise<void> {
    await this.prisma.$transaction(
      async (tx) => {
        await this.lockProduct(tx, userId, productId);
        await tx.product.update({
          where: { id: productId },
          data: { imageUrl: null },
        });
        // Replaced/removed images remain readable; unreferenced files need separate maintenance.
      },
      { maxWait: 5_000, timeout: 15_000 },
    );
  }

  async getImage(filename: string): Promise<StreamableFile> {
    if (!filenamePattern.test(filename))
      throw new NotFoundException('Görsel bulunamadı.');
    try {
      const handle = await open(
        join(directory(), filename),
        constants.O_RDONLY | constants.O_NOFOLLOW,
      );
      try {
        const stat = await handle.stat();
        if (!stat.isFile() || stat.size < 1 || stat.size > outputLimit)
          throw new Error('Invalid image file');
        return new StreamableFile(
          handle.createReadStream({ autoClose: true }),
          {
            type: 'image/webp',
            length: stat.size,
          },
        );
      } catch (error) {
        await handle.close();
        throw error;
      }
    } catch {
      throw new NotFoundException('Görsel bulunamadı.');
    }
  }
}
