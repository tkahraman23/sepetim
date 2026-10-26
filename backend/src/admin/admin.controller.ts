import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Inject,
  Param,
  Patch,
  UseGuards,
} from '@nestjs/common';
import { AdminGuard } from '../auth/admin.guard.js';
import { AuthGuard } from '../auth/auth.guard.js';
import { AdminService } from './admin.service.js';
import { buildDemoReport } from './demo-report.js';

function parsePurchasePrice(body: unknown): string | null {
  if (
    typeof body !== 'object' ||
    body === null ||
    Array.isArray(body) ||
    Object.keys(body).length !== 1 ||
    !('purchasePrice' in body)
  ) {
    throw new BadRequestException('Yalnızca purchasePrice alanını gönder.');
  }

  const value = body.purchasePrice;
  if (value === null) return null;
  if (
    typeof value !== 'string' ||
    !/^(?:0|[1-9]\d{0,7})(?:\.\d{1,2})?$/u.test(value)
  ) {
    throw new BadRequestException(
      'Alış fiyatı 0 ile 99999999.99 arasında, en fazla iki ondalıklı bir metin olmalı.',
    );
  }
  return value;
}

@Controller('admin')
@UseGuards(AuthGuard, AdminGuard)
export class AdminController {
  constructor(@Inject(AdminService) private readonly admin: AdminService) {}

  @Get('products')
  products() {
    return this.admin.findProducts();
  }

  @Patch('products/:id/purchase-price')
  updatePurchasePrice(@Param('id') rawId: string, @Body() body: unknown) {
    if (!/^[1-9]\d{0,9}$/u.test(rawId) || Number(rawId) > 2_147_483_647) {
      throw new BadRequestException('Geçerli bir ürün kimliği gönder.');
    }
    return this.admin.updatePurchasePrice(
      Number(rawId),
      parsePurchasePrice(body),
    );
  }

  @Get('reports/demo')
  demoReport() {
    return buildDemoReport();
  }
}
