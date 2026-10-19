import {
  BadRequestException,
  Controller,
  Get,
  Inject,
  Param,
  ParseIntPipe,
  Query,
} from '@nestjs/common';
import { ProductsService } from './products.service.js';

@Controller('products')
export class ProductsController {
  constructor(
    @Inject(ProductsService)
    private readonly productsService: ProductsService,
  ) {}

  @Get()
  findAll(
    @Query('categoryId', new ParseIntPipe({ optional: true }))
    categoryId?: number,
    @Query('q') q?: unknown,
  ) {
    if (
      categoryId !== undefined &&
      (categoryId < 1 || categoryId > 2_147_483_647)
    ) {
      throw new BadRequestException(
        'categoryId, 1 ile 2147483647 arasında olmalı.',
      );
    }

    if (q !== undefined && typeof q !== 'string') {
      throw new BadRequestException('q bir metin olmalı.');
    }

    const search = typeof q === 'string' ? q.trim() : undefined;

    if (search !== undefined && search.length > 100) {
      throw new BadRequestException('Arama en fazla 100 karakter olabilir.');
    }

    return this.productsService.findAll(categoryId, search);
  }

  @Get(':slug')
  findOne(@Param('slug') slug: string) {
    return this.productsService.findOne(slug);
  }
}
