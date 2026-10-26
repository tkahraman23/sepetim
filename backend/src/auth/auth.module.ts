import { Module } from '@nestjs/common';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { PrismaModule } from '../prisma/prisma.module.js';
import { AdminAccountController } from './admin-account.controller.js';
import { AdminGuard } from './admin.guard.js';
import { AuthController } from './auth.controller.js';
import { AuthGuard } from './auth.guard.js';
import { AuthService } from './auth.service.js';

function accountTracker(request: Record<string, unknown>): string {
  const body = request.body;
  const email =
    typeof body === 'object' &&
    body !== null &&
    'email' in body &&
    typeof body.email === 'string'
      ? body.email.trim().normalize('NFC').toLowerCase()
      : '';
  return `${typeof request.ip === 'string' ? request.ip : ''}|${email}`;
}

@Module({
  imports: [
    PrismaModule,
    ThrottlerModule.forRoot([
      { name: 'ip', ttl: 60_000, limit: 20 },
      { name: 'account', ttl: 60_000, limit: 5, getTracker: accountTracker },
    ]),
  ],
  controllers: [AuthController, AdminAccountController],
  providers: [AuthService, AuthGuard, AdminGuard, ThrottlerGuard],
  exports: [AuthService, AuthGuard, AdminGuard],
})
export class AuthModule {}
