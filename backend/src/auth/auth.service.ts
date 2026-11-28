import { createHash, randomBytes } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type {
  ChangePasswordInput,
  LoginInput,
  RegistrationInput,
  ResetPasswordInput,
} from './auth.input.js';
import { hashSessionToken, SESSION_TTL_MS } from './auth.session.js';
import type { AccountUser } from './auth.types.js';
import {
  passwordResetOrigin,
  PASSWORD_RESET_TTL_MS,
  sendPasswordResetMail,
} from './password-reset.mail.js';
import { hashPassword, verifyPassword } from './password.js';

const publicFields = { id: true, name: true, email: true, role: true } as const;

function hasPrismaCode(error: unknown, code: string): boolean {
  return error instanceof Error && 'code' in error && error.code === code;
}

function invalidResetLink(): BadRequestException {
  return new BadRequestException(
    'Parola sıfırlama bağlantısı geçersiz veya süresi dolmuş.',
  );
}

function hashResetToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

async function lockActiveAccount(
  tx: Prisma.TransactionClient,
  userId: number,
): Promise<string | undefined> {
  // Serialize password changes, reset issuance, and logins for this account.
  const rows = await tx.$queryRaw<{ passwordHash: string }[]>`
    SELECT "password_hash" AS "passwordHash"
      FROM "users"
      WHERE "id" = ${userId} AND "is_active" = true
      FOR NO KEY UPDATE
  `;
  return rows[0]?.passwordHash;
}

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  async register(input: RegistrationInput, previousToken?: string) {
    const passwordHash = await hashPassword(input.password);
    const token = randomBytes(32).toString('base64url');
    try {
      const user = await this.prisma.$transaction(async (tx) => {
        const account = await tx.user.create({
          data: {
            name: input.name,
            email: input.email,
            passwordHash,
            role: 'CUSTOMER',
          },
          select: publicFields,
        });
        await this.saveSession(tx, account.id, token, previousToken);
        return account;
      });
      return { user, token };
    } catch (error) {
      if (hasPrismaCode(error, 'P2002'))
        throw new ConflictException('Bu e-posta adresi zaten kullanılıyor.');
      throw error;
    }
  }

  async login(input: LoginInput, previousToken?: string) {
    const account = await this.prisma.user.findUnique({
      where: { email: input.email },
    });
    const valid = await verifyPassword(input.password, account?.passwordHash);
    if (!valid || !account?.isActive) {
      throw new UnauthorizedException('E-posta veya parola hatalı.');
    }

    const token = randomBytes(32).toString('base64url');
    const user = await this.prisma.$transaction(async (tx) => {
      const currentHash = await lockActiveAccount(tx, account.id);
      if (currentHash !== account.passwordHash) {
        throw new UnauthorizedException('E-posta veya parola hatalı.');
      }
      await this.saveSession(tx, account.id, token, previousToken);
      return tx.user.findUniqueOrThrow({
        where: { id: account.id },
        select: publicFields,
      });
    });
    return { user, token };
  }

  async createAdmin(input: RegistrationInput): Promise<AccountUser> {
    const passwordHash = await hashPassword(input.password);
    try {
      return await this.prisma.user.create({
        data: {
          name: input.name,
          email: input.email,
          passwordHash,
          role: 'ADMIN',
        },
        select: publicFields,
      });
    } catch (error) {
      if (hasPrismaCode(error, 'P2002'))
        throw new ConflictException(
          'Bu e-posta adresi zaten kullanılıyor. Yeni bir e-posta kullan.',
        );
      throw error;
    }
  }

  async currentUser(token?: string): Promise<AccountUser> {
    if (!token) throw new UnauthorizedException('Oturum açman gerekiyor.');
    const session = await this.prisma.authSession.findFirst({
      where: {
        tokenHash: hashSessionToken(token),
        expiresAt: { gt: new Date() },
        user: { isActive: true },
      },
      select: { user: { select: publicFields } },
    });
    if (!session) throw new UnauthorizedException('Oturum açman gerekiyor.');
    return session.user;
  }

  async updateProfile(userId: number, name: string): Promise<AccountUser> {
    try {
      return await this.prisma.user.update({
        where: { id: userId, isActive: true },
        data: { name },
        select: publicFields,
      });
    } catch (error) {
      if (hasPrismaCode(error, 'P2025')) {
        throw new UnauthorizedException('Oturum açman gerekiyor.');
      }
      throw error;
    }
  }

  async changePassword(
    userId: number,
    sessionToken: string | undefined,
    input: ChangePasswordInput,
  ) {
    if (!sessionToken) {
      throw new UnauthorizedException('Oturum açman gerekiyor.');
    }
    const account = await this.prisma.user.findUnique({
      where: { id: userId, isActive: true },
      select: { passwordHash: true },
    });
    if (!account) throw new UnauthorizedException('Oturum açman gerekiyor.');
    if (!(await verifyPassword(input.currentPassword, account.passwordHash))) {
      throw new BadRequestException('Mevcut parolan yanlış.');
    }

    const passwordHash = await hashPassword(input.newPassword);
    const token = randomBytes(32).toString('base64url');
    const user = await this.prisma.$transaction(async (tx) => {
      if ((await lockActiveAccount(tx, userId)) !== account.passwordHash) {
        throw new UnauthorizedException('Oturum açman gerekiyor.');
      }
      const session = await tx.authSession.deleteMany({
        where: {
          userId,
          tokenHash: hashSessionToken(sessionToken),
          expiresAt: { gt: new Date() },
        },
      });
      if (session.count !== 1) {
        throw new UnauthorizedException('Oturum açman gerekiyor.');
      }
      await this.revokePasswordAccess(tx, userId);
      const updated = await tx.user.update({
        where: { id: userId },
        data: { passwordHash },
        select: publicFields,
      });
      await this.insertSession(tx, userId, token, new Date());
      return updated;
    });
    return { user, token };
  }

  forgotPassword(email: string): void {
    const origin = passwordResetOrigin();
    if (!origin) return;
    // Account lookup and delivery do not affect the public response.
    void this.deliverPasswordReset(email, origin).catch(() => {
      this.logger.warn('Parola sıfırlama isteği işlenemedi.');
    });
  }

  async resetPassword(input: ResetPasswordInput): Promise<void> {
    const tokenHash = hashResetToken(input.token);
    const reset = await this.prisma.passwordResetToken.findFirst({
      where: {
        tokenHash,
        expiresAt: { gt: new Date() },
        user: { isActive: true },
      },
      select: { userId: true },
    });
    if (!reset) throw invalidResetLink();

    const passwordHash = await hashPassword(input.newPassword);
    await this.prisma.$transaction(async (tx) => {
      if (!(await lockActiveAccount(tx, reset.userId))) {
        throw invalidResetLink();
      }
      const consumed = await tx.passwordResetToken.deleteMany({
        where: { tokenHash, expiresAt: { gt: new Date() } },
      });
      if (consumed.count !== 1) throw invalidResetLink();
      await tx.user.update({
        where: { id: reset.userId },
        data: { passwordHash },
      });
      await this.revokePasswordAccess(tx, reset.userId);
    });
  }

  private async deliverPasswordReset(email: string, origin: string) {
    const account = await this.prisma.user.findUnique({
      where: { email, isActive: true },
      select: { id: true },
    });
    if (!account) return;

    const token = randomBytes(32).toString('base64url');
    const tokenHash = hashResetToken(token);
    const issued = await this.prisma.$transaction(async (tx) => {
      if (!(await lockActiveAccount(tx, account.id))) return false;
      const expiresAt = new Date(Date.now() + PASSWORD_RESET_TTL_MS);
      await tx.passwordResetToken.upsert({
        where: { userId: account.id },
        update: { tokenHash, expiresAt },
        create: { userId: account.id, tokenHash, expiresAt },
      });
      return true;
    });
    if (!issued) return;
    if (!(await sendPasswordResetMail(email, origin, token))) {
      await this.prisma.passwordResetToken.deleteMany({ where: { tokenHash } });
      this.logger.warn('Yerel parola sıfırlama e-postası gönderilemedi.');
    }
  }

  private async revokePasswordAccess(
    tx: Prisma.TransactionClient,
    userId: number,
  ): Promise<void> {
    await tx.authSession.deleteMany({ where: { userId } });
    await tx.passwordResetToken.deleteMany({ where: { userId } });
  }

  async logout(token?: string): Promise<void> {
    if (token)
      await this.prisma.authSession.deleteMany({
        where: { tokenHash: hashSessionToken(token) },
      });
  }

  private async saveSession(
    tx: Prisma.TransactionClient,
    userId: number,
    token: string,
    previousToken?: string,
  ): Promise<void> {
    const now = new Date();
    await tx.authSession.deleteMany({
      where: {
        OR: [
          { expiresAt: { lte: now } },
          ...(previousToken
            ? [{ tokenHash: hashSessionToken(previousToken) }]
            : []),
        ],
      },
    });
    await this.insertSession(tx, userId, token, now);
  }

  private async insertSession(
    tx: Prisma.TransactionClient,
    userId: number,
    token: string,
    now: Date,
  ): Promise<void> {
    await tx.authSession.create({
      data: {
        userId,
        tokenHash: hashSessionToken(token),
        expiresAt: new Date(now.getTime() + SESSION_TTL_MS),
      },
    });
  }
}
