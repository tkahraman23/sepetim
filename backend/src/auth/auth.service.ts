import { randomBytes } from 'node:crypto';
import {
  ConflictException,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { LoginInput, RegistrationInput } from './auth.input.js';
import { hashSessionToken, SESSION_TTL_MS } from './auth.session.js';
import type { AccountUser } from './auth.types.js';
import { hashPassword, verifyPassword } from './password.js';

const publicFields = { id: true, name: true, email: true, role: true } as const;

function isDuplicate(error: unknown): boolean {
  return error instanceof Error && 'code' in error && error.code === 'P2002';
}

@Injectable()
export class AuthService {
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
      if (isDuplicate(error))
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
    await this.prisma.$transaction((tx) =>
      this.saveSession(tx, account.id, token, previousToken),
    );
    const user: AccountUser = {
      id: account.id,
      name: account.name,
      email: account.email,
      role: account.role,
    };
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
      if (isDuplicate(error))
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
    await tx.authSession.create({
      data: {
        userId,
        tokenHash: hashSessionToken(token),
        expiresAt: new Date(now.getTime() + SESSION_TTL_MS),
      },
    });
  }
}
