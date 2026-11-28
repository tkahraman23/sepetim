import {
  Body,
  ConflictException,
  Controller,
  Get,
  HttpCode,
  Inject,
  Patch,
  Post,
  Req,
  Res,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { ThrottlerGuard } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { AuthGuard } from './auth.guard.js';
import {
  parseChangePassword,
  parseForgotPassword,
  parseLogin,
  parseProfile,
  parseRegistration,
  parseResetPassword,
} from './auth.input.js';
import { AuthService } from './auth.service.js';
import {
  readSessionToken,
  sessionCookieName,
  sessionCookieOptions,
  SESSION_TTL_MS,
} from './auth.session.js';
import type { AuthenticatedRequest } from './auth.types.js';

function accountId(request: AuthenticatedRequest): number {
  if (!request.user) throw new UnauthorizedException('Oturum açman gerekiyor.');
  const expected = request.headers['x-sepetim-account-id'];
  if (expected !== undefined && expected !== String(request.user.id))
    throw new ConflictException(
      'Hesap değişti. Sayfayı yenileyip tekrar giriş yap.',
    );
  return request.user.id;
}

function setSessionCookie(response: Response, token: string): void {
  response.cookie(sessionCookieName(), token, {
    ...sessionCookieOptions(),
    maxAge: SESSION_TTL_MS,
  });
}

@Controller('auth')
export class AuthController {
  constructor(@Inject(AuthService) private readonly auth: AuthService) {}

  @Post('register')
  @UseGuards(ThrottlerGuard)
  async register(
    @Body() body: unknown,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    const result = await this.auth.register(
      parseRegistration(body),
      readSessionToken(request.headers.cookie),
    );
    setSessionCookie(response, result.token);
    return result.user;
  }

  @Post('login')
  @HttpCode(200)
  @UseGuards(ThrottlerGuard)
  async login(
    @Body() body: unknown,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    const result = await this.auth.login(
      parseLogin(body),
      readSessionToken(request.headers.cookie),
    );
    setSessionCookie(response, result.token);
    return result.user;
  }

  @Get('me')
  @UseGuards(AuthGuard)
  me(@Req() request: AuthenticatedRequest) {
    return request.user;
  }

  @Patch('profile')
  @UseGuards(AuthGuard)
  updateProfile(@Body() body: unknown, @Req() request: AuthenticatedRequest) {
    return this.auth.updateProfile(accountId(request), parseProfile(body));
  }

  @Post('change-password')
  @HttpCode(200)
  @UseGuards(ThrottlerGuard, AuthGuard)
  async changePassword(
    @Body() body: unknown,
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true }) response: Response,
  ) {
    const result = await this.auth.changePassword(
      accountId(request),
      readSessionToken(request.headers.cookie),
      parseChangePassword(body),
    );
    setSessionCookie(response, result.token);
    return result.user;
  }

  @Post('forgot-password')
  @HttpCode(204)
  @UseGuards(ThrottlerGuard)
  forgotPassword(@Body() body: unknown): void {
    this.auth.forgotPassword(parseForgotPassword(body));
  }

  @Post('reset-password')
  @HttpCode(204)
  @UseGuards(ThrottlerGuard)
  async resetPassword(
    @Body() body: unknown,
    @Res({ passthrough: true }) response: Response,
  ) {
    await this.auth.resetPassword(parseResetPassword(body));
    response.clearCookie(sessionCookieName(), sessionCookieOptions());
  }

  @Post('logout')
  @HttpCode(204)
  async logout(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    await this.auth.logout(readSessionToken(request.headers.cookie));
    response.clearCookie(sessionCookieName(), sessionCookieOptions());
  }
}
