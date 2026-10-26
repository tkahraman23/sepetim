import { Controller, Get, Req, UseGuards } from '@nestjs/common';
import { AdminGuard } from './admin.guard.js';
import { AuthGuard } from './auth.guard.js';
import type { AuthenticatedRequest } from './auth.types.js';

@Controller('admin')
@UseGuards(AuthGuard, AdminGuard)
export class AdminAccountController {
  @Get('me')
  me(@Req() request: AuthenticatedRequest) {
    return request.user;
  }
}
