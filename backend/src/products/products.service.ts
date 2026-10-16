import { Inject, Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';

@Injectable()
export class ProductsService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  findAll(categoryId?: number) {
    return this.prisma.product.findMany({
      where: {
        isActive: true,
        ...(categoryId !== undefined ? { categoryId } : {}),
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
}
