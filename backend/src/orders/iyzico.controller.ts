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
  Res,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { AuthGuard } from '../auth/auth.guard.js';
import type { AuthenticatedRequest } from '../auth/auth.types.js';
import { IyzicoCheckoutService } from './iyzico-checkout.service.js';
import { sandboxConfiguration } from './iyzico.config.js';
import {
  parseCallbackToken,
  parseIdempotencyKey,
  parseOrderId,
  validateEmptyPaymentBody,
} from './orders.input.js';

function customerId(request: AuthenticatedRequest): number {
  if (!request.user) throw new UnauthorizedException('Oturum açman gerekiyor.');
  if (request.user.role !== 'CUSTOMER')
    throw new ForbiddenException('Müşteri hesabı gerekli.');
  return request.user.id;
}

@Controller()
@UseGuards(AuthGuard)
export class IyzicoController {
  constructor(
    @Inject(IyzicoCheckoutService)
    private readonly checkout: IyzicoCheckoutService,
  ) {}

  @Get('payments/config')
  configuration(@Req() request: AuthenticatedRequest) {
    customerId(request);
    return { provider: 'IYZICO_SANDBOX', ...sandboxConfiguration() };
  }

  @Get('orders/:id/iyzico-checkout')
  find(@Req() request: AuthenticatedRequest, @Param('id') id: string) {
    return this.checkout.find(customerId(request), parseOrderId(id));
  }

  @Post('orders/:id/iyzico-checkout')
  @HttpCode(200)
  initialize(
    @Req() request: AuthenticatedRequest,
    @Param('id') id: string,
    @Headers('idempotency-key') key: unknown,
    @Body() body: unknown,
  ) {
    const userId = customerId(request);
    validateEmptyPaymentBody(body);
    const ip = (request.ip ?? '127.0.0.1').replace(/^::ffff:/, '');
    return this.checkout.initialize(
      userId,
      parseOrderId(id),
      parseIdempotencyKey(key),
      ip === '::1' ? '127.0.0.1' : ip,
    );
  }

  @Post('orders/:id/iyzico-checkout/verify')
  @HttpCode(200)
  verify(
    @Req() request: AuthenticatedRequest,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    const userId = customerId(request);
    validateEmptyPaymentBody(body);
    return this.checkout.verify(userId, parseOrderId(id));
  }
}

@Controller('payments/iyzico')
export class IyzicoCallbackController {
  constructor(
    @Inject(IyzicoCheckoutService)
    private readonly checkout: IyzicoCheckoutService,
  ) {}

  @Post('callback/:id')
  async callback(
    @Param('id') id: string,
    @Body() body: unknown,
    @Res() response: Response,
  ) {
    const target = await this.checkout.callback(
      parseOrderId(id),
      parseCallbackToken(body),
    );
    response.setHeader('Referrer-Policy', 'no-referrer');
    return response.redirect(303, target);
  }
}
