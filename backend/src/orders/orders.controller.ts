import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Headers,
  HttpCode,
  Inject,
  Param,
  Post,
  Req,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard } from '../auth/auth.guard.js';
import type { AuthenticatedRequest } from '../auth/auth.types.js';
import {
  parseIdempotencyKey,
  parseOrderId,
  parseOrderInput,
  parsePaymentInput,
} from './orders.input.js';
import { OrdersService } from './orders.service.js';
import { PaymentsService } from './payments.service.js';

function customerId(request: AuthenticatedRequest): number {
  if (!request.user) throw new UnauthorizedException('Oturum açman gerekiyor.');
  if (request.user.role !== 'CUSTOMER')
    throw new ForbiddenException(
      'Sipariş oluşturmak için müşteri hesabı gerekli.',
    );
  return request.user.id;
}

@Controller('orders')
@UseGuards(AuthGuard)
export class OrdersController {
  constructor(
    @Inject(OrdersService) private readonly orders: OrdersService,
    @Inject(PaymentsService) private readonly payments: PaymentsService,
  ) {}

  @Get()
  findAll(@Req() request: AuthenticatedRequest) {
    return this.orders.findAll(customerId(request));
  }

  @Get(':id')
  findOne(@Req() request: AuthenticatedRequest, @Param('id') id: string) {
    return this.orders.findOne(customerId(request), parseOrderId(id));
  }

  @Post()
  create(
    @Req() request: AuthenticatedRequest,
    @Headers('idempotency-key') key: unknown,
    @Headers('x-sepetim-account-id') expected: unknown,
    @Body() body: unknown,
  ) {
    const userId = customerId(request);
    const input = parseOrderInput(body);
    if (
      (expected !== undefined || input.cartVersion !== undefined) &&
      expected !== String(userId)
    )
      throw new ForbiddenException('Sipariş için müşteri oturumunu yenile.');
    return this.orders.create(userId, parseIdempotencyKey(key), input);
  }
  @Post(':id/payment-simulation')
  @HttpCode(200)
  simulatePayment(
    @Req() request: AuthenticatedRequest,
    @Param('id') id: string,
    @Headers('idempotency-key') key: unknown,
    @Body() body: unknown,
  ) {
    const userId = customerId(request);
    return this.payments.simulate(
      userId,
      parseOrderId(id),
      parseIdempotencyKey(key),
      parsePaymentInput(body),
    );
  }
}
