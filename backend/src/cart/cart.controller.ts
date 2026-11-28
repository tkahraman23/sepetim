import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Headers,
  HttpCode,
  Inject,
  Post,
  Req,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard } from '../auth/auth.guard.js';
import type { AuthenticatedRequest } from '../auth/auth.types.js';
import { parseCartChange, parseCartImport } from './cart.input.js';
import { CartService } from './cart.service.js';

function account(request: AuthenticatedRequest, expected: unknown): number {
  if (!request.user) throw new UnauthorizedException('Oturum açman gerekiyor.');
  if (request.user.role !== 'CUSTOMER' || expected !== String(request.user.id))
    throw new ForbiddenException('Bu sepet için müşteri oturumunu yenile.');
  return request.user.id;
}

@Controller('cart')
@UseGuards(AuthGuard)
export class CartController {
  constructor(@Inject(CartService) private readonly cart: CartService) {}

  @Get()
  get(
    @Req() request: AuthenticatedRequest,
    @Headers('x-sepetim-account-id') expected: unknown,
  ) {
    return this.cart.get(account(request, expected));
  }

  @Post('changes')
  @HttpCode(200)
  change(
    @Req() request: AuthenticatedRequest,
    @Headers('x-sepetim-account-id') expected: unknown,
    @Body() body: unknown,
  ) {
    return this.cart.change(account(request, expected), parseCartChange(body));
  }

  @Post('import')
  @HttpCode(200)
  importLegacy(
    @Req() request: AuthenticatedRequest,
    @Headers('x-sepetim-account-id') expected: unknown,
    @Body() body: unknown,
  ) {
    return this.cart.importLegacy(
      account(request, expected),
      parseCartImport(body),
    );
  }
}
