import { createHash } from 'node:crypto';
import {
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  cartCapacity,
  type parseCartChange,
  type parseCartImport,
} from './cart.input.js';

const productFields = {
  id: true,
  name: true,
  slug: true,
  price: true,
  stock: true,
  imageUrl: true,
  isActive: true,
} as const;

async function snapshot(db: Prisma.TransactionClient, userId: number) {
  const cart = await db.cart.findUnique({
    where: { userId },
    select: {
      version: true,
      items: {
        orderBy: { productId: 'asc' },
        select: { quantity: true, product: { select: productFields } },
      },
    },
  });
  let stockAdjusted = false;
  const items = (cart?.items ?? []).flatMap(({ product, quantity }) => {
    const { isActive, ...publicProduct } = product;
    const available = isActive ? Math.min(quantity, product.stock) : 0;
    if (quantity !== available) stockAdjusted = true;
    return available > 0
      ? [
          {
            product: { ...publicProduct, price: product.price.toFixed(2) },
            quantity: available,
          },
        ]
      : [];
  });
  return { version: String(cart?.version ?? 0n), items, stockAdjusted };
}

@Injectable()
export class CartService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  get(userId: number) {
    return this.prisma.$transaction((tx) => snapshot(tx, userId), {
      isolationLevel: 'RepeatableRead',
    });
  }

  private mutate<T>(
    userId: number,
    run: (tx: Prisma.TransactionClient) => Promise<T>,
  ) {
    return this.prisma.$transaction(async (tx) => {
      // Same lock as order creation, so a cart mutation cannot overwrite a checkout.
      const [account] = await tx.$queryRaw<
        Array<{ isActive: boolean; role: string }>
      >`
        SELECT "is_active" AS "isActive", "role"::text AS "role"
        FROM "users" WHERE "id" = ${userId} FOR UPDATE
      `;
      if (!account?.isActive)
        throw new UnauthorizedException('Oturumun geçerli değil.');
      if (account.role !== 'CUSTOMER')
        throw new ForbiddenException('Müşteri hesabı gerekli.');
      await tx.cart.upsert({
        where: { userId },
        create: { userId },
        update: {},
      });
      return run(tx);
    });
  }

  change(userId: number, input: ReturnType<typeof parseCartChange>) {
    const { productId, action, operationId } = input;
    const requestHash = createHash('sha256')
      .update(JSON.stringify({ productId, action }))
      .digest('hex');
    return this.mutate(userId, async (tx) => {
      const prior = await tx.cartOperation.findUnique({
        where: { userId_operationId: { userId, operationId } },
      });
      if (prior) {
        if (prior.requestHash !== requestHash)
          throw new ConflictException(
            'Bu sepet işlem anahtarı başka bir değişiklik için kullanılmış.',
          );
        return snapshot(tx, userId);
      }

      const where = { userId_productId: { userId, productId } };
      if (action === 'remove') {
        await tx.cartItem.deleteMany({ where: { userId, productId } });
      } else {
        const item = await tx.cartItem.findUnique({
          where,
          select: { quantity: true },
        });
        const product = await tx.product.findUnique({
          where: { id: productId },
          select: { isActive: true, stock: true },
        });
        const available = product?.isActive ? product.stock : 0;
        const quantity = Math.min(item?.quantity ?? 0, available) + action;
        if (action === 1 && quantity > available)
          throw new ConflictException(
            'Bu ürünün sepetine eklenebilecek stoğu yok.',
          );
        if (quantity <= 0) {
          await tx.cartItem.deleteMany({ where: { userId, productId } });
        } else {
          if (!item) {
            // Stale rows should not occupy one of the available product slots.
            await tx.cartItem.deleteMany({
              where: {
                userId,
                product: { is: { OR: [{ isActive: false }, { stock: 0 }] } },
              },
            });
            if (
              (await tx.cartItem.count({ where: { userId } })) >= cartCapacity
            )
              throw new ConflictException(
                'Sepetine en fazla 100 farklı ürün ekleyebilirsin.',
              );
          }
          await tx.cartItem.upsert({
            where,
            create: { userId, productId, quantity },
            update: { quantity },
          });
        }
      }
      await tx.cartOperation.create({
        data: { userId, operationId, requestHash },
      });
      await tx.cart.update({
        where: { userId },
        data: { version: { increment: 1 } },
      });
      return snapshot(tx, userId);
    });
  }

  importLegacy(userId: number, imported: ReturnType<typeof parseCartImport>) {
    return this.mutate(userId, async (tx) => {
      const cart = await tx.cart.findUniqueOrThrow({
        where: { userId },
        select: {
          legacyImported: true,
          items: { select: { productId: true, quantity: true } },
        },
      });
      if (cart.legacyImported) return snapshot(tx, userId);

      const existing = new Map(
        cart.items.map(({ productId, quantity }) => [productId, quantity]),
      );
      const bySlug = new Map(
        imported.map(({ slug, quantity }) => [slug, quantity]),
      );
      const products = await tx.product.findMany({
        where: {
          slug: { in: [...bySlug.keys()] },
          isActive: true,
          stock: { gt: 0 },
        },
        select: { id: true, slug: true, stock: true },
        orderBy: { id: 'asc' },
      });
      for (const product of products) {
        const current = existing.get(product.id);
        if (current === undefined && existing.size >= cartCapacity) continue;
        const quantity = Math.min(
          product.stock,
          Math.max(current ?? 0, bySlug.get(product.slug) ?? 0),
        );
        await tx.cartItem.upsert({
          where: { userId_productId: { userId, productId: product.id } },
          create: { userId, productId: product.id, quantity },
          update: { quantity },
        });
        existing.set(product.id, quantity);
      }
      await tx.cart.update({
        where: { userId },
        data: { legacyImported: true, version: { increment: 1 } },
      });
      return snapshot(tx, userId);
    });
  }
}
