import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  Inject,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { AdminGuard } from '../auth/admin.guard.js';
import { AuthGuard } from '../auth/auth.guard.js';
import type { AuthenticatedRequest } from '../auth/auth.types.js';
import { IyzicoCheckoutService } from '../orders/iyzico-checkout.service.js';
import {
  parseIdempotencyKey,
  parseOrderId,
  validateEmptyPaymentBody,
} from '../orders/orders.input.js';
import {
  parseAdminId,
  parseCategoryCreate,
  parseCategoryUpdate,
  parseMoney,
  parseProductCreate,
  parseProductUpdate,
  parseStockReceipt,
} from './admin.input.js';
import { AdminService } from './admin.service.js';
import { buildDemoReport } from './demo-report.js';
import { parseSalesDays } from './sales-report.js';

function actor(request: AuthenticatedRequest): number {
  if (!request.user) throw new UnauthorizedException('Oturum açman gerekiyor.');
  return request.user.id;
}

@Controller('admin')
@UseGuards(AuthGuard, AdminGuard)
export class AdminController {
  constructor(
    @Inject(AdminService) private readonly admin: AdminService,
    @Inject(IyzicoCheckoutService)
    private readonly checkout: IyzicoCheckoutService,
  ) {}

  @Get('orders')
  orders() {
    return this.admin.findOrders();
  }

  @Post('orders/:id/reconcile')
  @HttpCode(200)
  reconcileOrder(@Param('id') id: string, @Body() body: unknown) {
    validateEmptyPaymentBody(body);
    return this.checkout.reconcile(parseOrderId(id));
  }

  @Post('orders/:id/refund/verify')
  @HttpCode(200)
  verifyOrderRefund(@Param('id') id: string, @Body() body: unknown) {
    validateEmptyPaymentBody(body);
    return this.checkout.verifyRefund(parseOrderId(id));
  }

  @Get('products')
  products() {
    return this.admin.findProducts();
  }

  @Post('products')
  createProduct(@Req() request: AuthenticatedRequest, @Body() input: unknown) {
    return this.admin.createProduct(actor(request), parseProductCreate(input));
  }

  @Patch('products/:id')
  updateProduct(
    @Req() request: AuthenticatedRequest,
    @Param('id') id: string,
    @Body() input: unknown,
  ) {
    return this.admin.updateProduct(
      actor(request),
      parseAdminId(id),
      parseProductUpdate(input),
    );
  }

  @Patch('products/:id/purchase-price')
  updatePurchasePrice(
    @Req() request: AuthenticatedRequest,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    if (
      typeof body !== 'object' ||
      body === null ||
      Array.isArray(body) ||
      Object.keys(body).length !== 1 ||
      !('purchasePrice' in body)
    )
      throw new BadRequestException('Yalnızca purchasePrice alanını gönder.');
    return this.admin.updatePurchasePrice(
      actor(request),
      parseAdminId(id),
      parseMoney(body.purchasePrice, true),
    );
  }

  @Get('categories')
  categories() {
    return this.admin.findCategories();
  }

  @Post('categories')
  createCategory(@Req() request: AuthenticatedRequest, @Body() body: unknown) {
    return this.admin.createCategory(actor(request), parseCategoryCreate(body));
  }

  @Patch('categories/:id')
  updateCategory(
    @Req() request: AuthenticatedRequest,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.admin.updateCategory(
      actor(request),
      parseAdminId(id),
      parseCategoryUpdate(body),
    );
  }

  @Delete('categories/:id')
  @HttpCode(204)
  async removeCategory(
    @Req() request: AuthenticatedRequest,
    @Param('id') id: string,
  ) {
    await this.admin.removeCategory(actor(request), parseAdminId(id));
  }

  @Get('stock-receipts')
  receipts(@Query('productId') id?: unknown) {
    return this.admin.findReceipts(
      id === undefined ? undefined : parseAdminId(id),
    );
  }

  @Post('products/:id/stock-receipts')
  createReceipt(
    @Req() request: AuthenticatedRequest,
    @Param('id') id: string,
    @Headers('idempotency-key') key: unknown,
    @Body() body: unknown,
  ) {
    return this.admin.createReceipt(
      actor(request),
      parseAdminId(id),
      parseIdempotencyKey(key),
      parseStockReceipt(body),
    );
  }

  @Get('reports/sales')
  salesReport(@Query('days') days?: unknown) {
    return this.admin.salesReport(parseSalesDays(days));
  }

  @Get('reports/demo')
  demoReport() {
    return buildDemoReport();
  }
}
