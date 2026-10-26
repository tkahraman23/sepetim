import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';

const productFields = {
  id: true,
  name: true,
  slug: true,
  price: true,
  purchasePrice: true,
  stock: true,
  isActive: true,
  category: { select: { id: true, name: true, slug: true } },
} as const;

@Injectable()
export class AdminService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  findProducts() {
    return this.prisma.product.findMany({
      orderBy: { id: 'asc' },
      select: productFields,
    });
  }

  async updatePurchasePrice(id: number, purchasePrice: string | null) {
    try {
      return await this.prisma.product.update({
        where: { id },
        data: { purchasePrice },
        select: productFields,
      });
    } catch (error) {
      if (
        typeof error === 'object' &&
        error !== null &&
        'code' in error &&
        error.code === 'P2025'
      ) {
        throw new NotFoundException('Ürün bulunamadı.');
      }
      throw error;
    }
  }
}
