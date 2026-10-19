import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';

@Injectable()
export class ProductsService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  findAll(categoryId?: number, search?: string) {
    const escapedSearch = search?.replace(/[\\%_]/g, '\\$&');

    return this.prisma.product.findMany({
      where: {
        isActive: true,
        ...(categoryId !== undefined ? { categoryId } : {}),
        ...(escapedSearch
          ? {
              name: {
                contains: escapedSearch,
                mode: 'insensitive' as const,
              },
            }
          : {}),
      },
      orderBy: { id: 'asc' },
      select: {
        id: true,
        name: true,
        slug: true,
        price: true,
        stock: true,
        imageUrl: true,
        category: {
          select: { id: true, name: true, slug: true },
        },
      },
    });
  }

  async findOne(slug: string) {
    const product = await this.prisma.product.findFirst({
      where: {
        slug,
        isActive: true,
      },
      select: {
        id: true,
        name: true,
        slug: true,
        description: true,
        price: true,
        stock: true,
        imageUrl: true,
        category: {
          select: { id: true, name: true, slug: true },
        },
      },
    });

    if (!product) {
      throw new NotFoundException('Ürün bulunamadı.');
    }

    return product;
  }
}
