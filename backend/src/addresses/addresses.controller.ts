import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  Patch,
  Post,
  Put,
  Req,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard } from '../auth/auth.guard.js';
import type { AuthenticatedRequest } from '../auth/auth.types.js';
import {
  parseAddressId,
  parseAddressInput,
  validateSelectionBody,
} from './addresses.input.js';
import { AddressesService } from './addresses.service.js';

function userId(request: AuthenticatedRequest): number {
  if (!request.user) throw new UnauthorizedException('Oturum açman gerekiyor.');
  return request.user.id;
}

@Controller('addresses')
@UseGuards(AuthGuard)
export class AddressesController {
  constructor(
    @Inject(AddressesService) private readonly addresses: AddressesService,
  ) {}

  @Get()
  findAll(@Req() request: AuthenticatedRequest) {
    return this.addresses.findAll(userId(request));
  }

  @Get(':id')
  findOne(@Req() request: AuthenticatedRequest, @Param('id') id: string) {
    return this.addresses.findOne(userId(request), parseAddressId(id));
  }

  @Post()
  create(@Req() request: AuthenticatedRequest, @Body() body: unknown) {
    return this.addresses.create(userId(request), parseAddressInput(body));
  }

  @Put(':id')
  update(
    @Req() request: AuthenticatedRequest,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.addresses.update(
      userId(request),
      parseAddressId(id),
      parseAddressInput(body),
    );
  }

  @Patch(':id/select')
  select(
    @Req() request: AuthenticatedRequest,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    validateSelectionBody(body);
    return this.addresses.select(userId(request), parseAddressId(id));
  }

  @Delete(':id')
  @HttpCode(204)
  async remove(@Req() request: AuthenticatedRequest, @Param('id') id: string) {
    await this.addresses.remove(userId(request), parseAddressId(id));
  }
}
