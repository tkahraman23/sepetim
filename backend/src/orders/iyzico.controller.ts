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
import {
  isIyzicoCallbackReady,
  readIyzicoConfig,
  sandboxConfiguration,
  unavailableCallbackMessage,
} from './iyzico.config.js';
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
  async configuration(@Req() request: AuthenticatedRequest) {
    customerId(request);
    const config = sandboxConfiguration();
    if (
      config.configured &&
      !(await isIyzicoCallbackReady(readIyzicoConfig().callbackBaseUrl))
    ) {
      return {
        provider: 'IYZICO_SANDBOX',
        configured: false,
        message: unavailableCallbackMessage,
      };
    }
    return { provider: 'IYZICO_SANDBOX', ...config };
  }

  @Post('orders/:id/cancel')
  @HttpCode(200)
  cancel(
    @Req() request: AuthenticatedRequest,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    validateEmptyPaymentBody(body);
    return this.checkout.cancel(customerId(request), parseOrderId(id));
  }

  @Post('orders/:id/refund')
  @HttpCode(200)
  requestRefund(
    @Req() request: AuthenticatedRequest,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    validateEmptyPaymentBody(body);
    return this.checkout.requestRefund(customerId(request), parseOrderId(id));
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
      request.headers.origin,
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
