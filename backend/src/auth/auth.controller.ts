import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ThrottlerGuard } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { AuthGuard } from './auth.guard.js';
import { parseLogin, parseRegistration } from './auth.input.js';
import { AuthService } from './auth.service.js';
import {
  readSessionToken,
  sessionCookieName,
  sessionCookieOptions,
  SESSION_TTL_MS,
} from './auth.session.js';
import type { AuthenticatedRequest } from './auth.types.js';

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
    response.cookie(sessionCookieName(), result.token, {
      ...sessionCookieOptions(),
      maxAge: SESSION_TTL_MS,
    });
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
    response.cookie(sessionCookieName(), result.token, {
      ...sessionCookieOptions(),
      maxAge: SESSION_TTL_MS,
    });
    return result.user;
  }

  @Get('me')
  @UseGuards(AuthGuard)
  me(@Req() request: AuthenticatedRequest) {
    return request.user;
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
