import { createHash } from 'node:crypto';
import {
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client.js';
import { orderFields, toDto } from '../orders/orders.view.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type {
  ProductCreateInput,
  ProductUpdateInput,
  StockReceiptInput,
} from './admin.input.js';
import { buildSalesReport, type SalesDays } from './sales-report.js';

export const adminProductFields = {
  id: true,
  name: true,
  slug: true,
  description: true,
  imageUrl: true,
  price: true,
  purchasePrice: true,
  stock: true,
  isActive: true,
  category: { select: { id: true, name: true, slug: true } },
} as const;

const receiptFields = {
  id: true,
  productId: true,
  productName: true,
  productSlug: true,
  quantity: true,
  unitCost: true,
  totalCost: true,
  stockBefore: true,
  stockAfter: true,
  supplier: true,
  note: true,
  createdById: true,
  createdByName: true,
  createdAt: true,
} as const;
type Receipt = Prisma.StockReceiptGetPayload<{ select: typeof receiptFields }>;
function receiptDto(value: Receipt) {
  return {
    id: value.id,
    productId: value.productId,
    productName: value.productName,
    productSlug: value.productSlug,
    quantity: value.quantity,
    unitCost: value.unitCost.toFixed(2),
    totalCost: value.totalCost.toFixed(2),
    stockBefore: value.stockBefore,
    stockAfter: value.stockAfter,
    supplier: value.supplier,
    note: value.note,
    createdBy: { id: value.createdById, name: value.createdByName },
    createdAt: value.createdAt.toISOString(),
  };
}
function money(value: bigint): string {
  return (
    (value / 100n).toString() + '.' + (value % 100n).toString().padStart(2, '0')
  );
}
function cents(value: string): bigint {
  const [whole, fraction = ''] = value.split('.');
  return BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'));
}

@Injectable()
export class AdminService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  salesReport(days: SalesDays) {
    return buildSalesReport(this.prisma, days);
  }

  async findOrders() {
    const orders = await this.prisma.order.findMany({
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 50,
      select: { ...orderFields, user: { select: { id: true, name: true } } },
    });
    return orders.map((order) => ({
      ...toDto(order),
      customer: order.user,
      ...(order.refundRequestedAt &&
      !order.refundedAt &&
      order.payment?.method === 'IYZICO_SANDBOX' &&
      order.payment.providerPaymentId
        ? { sandboxPaymentId: order.payment.providerPaymentId }
        : {}),
    }));
  }

  private async admin(tx: Prisma.TransactionClient, userId: number) {
    const accounts = await tx.$queryRaw<
      Array<{ id: number; name: string; role: string; isActive: boolean }>
    >`
      SELECT "id", "name", "role"::text AS "role", "is_active" AS "isActive"
      FROM "users" WHERE "id" = ${userId} FOR UPDATE
    `;
    if (!accounts[0]?.isActive)
      throw new UnauthorizedException('Oturumun geçerli değil.');
    if (accounts[0].role !== 'ADMIN')
      throw new ForbiddenException('Yönetici hesabı gerekli.');
    return accounts[0];
  }

  private async change<T>(
    run: (tx: Prisma.TransactionClient) => Promise<T>,
    userId: number,
  ): Promise<T> {
    try {
      return await this.prisma.$transaction(
        async (tx) => {
          const actor = await this.admin(tx, userId);
          void actor;
          return run(tx);
        },
        { maxWait: 5_000, timeout: 15_000 },
      );
    } catch (error) {
      const code =
        typeof error === 'object' && error !== null && 'code' in error
          ? error.code
          : null;
      if (code === 'P2002')
        throw new ConflictException(
          'Bu bağlantı adı veya işlem anahtarı zaten kullanılıyor.',
        );
      if (code === 'P2025') throw new NotFoundException('Kayıt bulunamadı.');
      if (code === 'P2003')
        throw new ConflictException(
          'Bu kayıt başka kayıtlarda kullanılıyor. Listeyi yenileyip tekrar dene.',
        );
      if (code === 'P2034')
        throw new ConflictException(
          'Kayıt başka bir işlemde değişti. Yenileyip tekrar dene.',
        );
      throw error;
    }
  }

  findProducts() {
    return this.prisma.product.findMany({
      orderBy: { id: 'asc' },
      select: adminProductFields,
    });
  }

  createProduct(userId: number, input: ProductCreateInput) {
    return this.change(async (tx) => {
      if (
        !(await tx.category.findUnique({
          where: { id: input.categoryId },
          select: { id: true },
        }))
      )
        throw new NotFoundException('Kategori bulunamadı.');
      return tx.product.create({
        data: { ...input, stock: 0 },
        select: adminProductFields,
      });
    }, userId);
  }

  updateProduct(userId: number, id: number, input: ProductUpdateInput) {
    return this.change(async (tx) => {
      if (
        !(await tx.product.findUnique({ where: { id }, select: { id: true } }))
      )
        throw new NotFoundException('Ürün bulunamadı.');
      if (
        input.categoryId !== undefined &&
        !(await tx.category.findUnique({
          where: { id: input.categoryId },
          select: { id: true },
        }))
      )
        throw new NotFoundException('Kategori bulunamadı.');
      return tx.product.update({
        where: { id },
        data: input,
        select: adminProductFields,
      });
    }, userId);
  }

  updatePurchasePrice(
    userId: number,
    id: number,
    purchasePrice: string | null,
  ) {
    return this.updateProduct(userId, id, { purchasePrice });
  }

  async findCategories() {
    const categories = await this.prisma.category.findMany({
      orderBy: { id: 'asc' },
      select: {
        id: true,
        name: true,
        slug: true,
        _count: { select: { products: true } },
      },
    });
    return categories.map(({ _count, ...category }) => ({
      ...category,
      productCount: _count.products,
    }));
  }

  createCategory(userId: number, input: { name: string; slug: string }) {
    return this.change(async (tx) => {
      const category = await tx.category.create({
        data: input,
        select: { id: true, name: true, slug: true },
      });
      return { ...category, productCount: 0 };
    }, userId);
  }

  updateCategory(userId: number, id: number, input: { name: string }) {
    return this.change(async (tx) => {
      const category = await tx.category.update({
        where: { id },
        data: input,
        select: {
          id: true,
          name: true,
          slug: true,
          _count: { select: { products: true } },
        },
      });
      const { _count, ...fields } = category;
      return { ...fields, productCount: _count.products };
    }, userId);
  }

  removeCategory(userId: number, id: number) {
    return this.change(async (tx) => {
      const rows = await tx.$queryRaw<
        Array<{ id: number }>
      >`SELECT "id" FROM "categories" WHERE "id" = ${id} FOR UPDATE`;
      if (rows.length === 0)
        throw new NotFoundException('Kategori bulunamadı.');
      if (await tx.product.count({ where: { categoryId: id } }))
        throw new ConflictException(
          'Ürün içeren kategoriyi silemezsin. Önce ürünleri başka kategoriye taşı.',
        );
      await tx.category.delete({ where: { id } });
    }, userId);
  }

  async findReceipts(productId?: number) {
    const receipts = await this.prisma.stockReceipt.findMany({
      where: productId === undefined ? {} : { productId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 100,
      select: receiptFields,
    });
    return receipts.map(receiptDto);
  }

  createReceipt(
    userId: number,
    productId: number,
    key: string,
    input: StockReceiptInput,
  ) {
    const requestHash = createHash('sha256')
      .update(JSON.stringify({ productId, ...input }))
      .digest('hex');
    return this.change(async (tx) => {
      const existing = await tx.stockReceipt.findUnique({
        where: {
          createdById_idempotencyKey: {
            createdById: userId,
            idempotencyKey: key,
          },
        },
        select: { ...receiptFields, requestHash: true },
      });
      if (existing) {
        if (existing.requestHash !== requestHash)
          throw new ConflictException(
            'Bu işlem anahtarı başka stok bilgileriyle kullanılmış.',
          );
        return receiptDto(existing);
      }
      const locked = await tx.$queryRaw<
        Array<{ id: number; name: string; slug: string; stock: number }>
      >`
        SELECT "id", "name", "slug", "stock" FROM "products" WHERE "id" = ${productId} FOR UPDATE
      `;
      const product = locked[0];
      if (!product) throw new NotFoundException('Ürün bulunamadı.');
      if (product.stock > 2_147_483_647 - input.quantity)
        throw new ConflictException('Stok miktarı izin verilen sınırı aşıyor.');
      const actor = await tx.user.findUniqueOrThrow({
        where: { id: userId },
        select: { name: true },
      });
      const changed = await tx.product.updateMany({
        where: {
          id: productId,
          stock: { lte: 2_147_483_647 - input.quantity },
        },
        data: {
          stock: { increment: input.quantity },
          purchasePrice: input.unitCost,
        },
      });
      if (changed.count !== 1)
        throw new ConflictException('Stok değişti. Yenileyip tekrar dene.');
      const receipt = await tx.stockReceipt.create({
        data: {
          productId,
          productName: product.name,
          productSlug: product.slug,
          ...input,
          totalCost: money(cents(input.unitCost) * BigInt(input.quantity)),
          stockBefore: product.stock,
          stockAfter: product.stock + input.quantity,
          createdById: userId,
          createdByName: actor.name,
          idempotencyKey: key,
          requestHash,
        },
        select: receiptFields,
      });
      return receiptDto(receipt);
    }, userId);
  }
}
