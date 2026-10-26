import {
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { AddressInput } from './addresses.input.js';

const addressFields = {
  id: true,
  title: true,
  recipientName: true,
  phone: true,
  city: true,
  district: true,
  neighborhood: true,
  addressLine: true,
  postalCode: true,
  isSelected: true,
} as const;

@Injectable()
export class AddressesService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  // Serialize changes for one account; different accounts do not block each other.
  private async lockAccount(tx: Prisma.TransactionClient, userId: number) {
    const users = await tx.$queryRaw<Array<{ id: number }>>`
      SELECT "id" FROM "users" WHERE "id" = ${userId} AND "is_active" = true FOR UPDATE
    `;
    if (users.length === 0)
      throw new UnauthorizedException('Oturumun geçerli değil.');
  }

  private async ownedAddress(
    tx: Prisma.TransactionClient,
    userId: number,
    id: number,
  ) {
    const address = await tx.address.findFirst({
      where: { id, userId },
      select: addressFields,
    });
    if (!address) throw new NotFoundException('Adres bulunamadı.');
    return address;
  }

  findAll(userId: number) {
    return this.prisma.address.findMany({
      where: { userId },
      orderBy: [{ isSelected: 'desc' }, { id: 'asc' }],
      select: addressFields,
    });
  }

  async findOne(userId: number, id: number) {
    const address = await this.prisma.address.findFirst({
      where: { id, userId },
      select: addressFields,
    });
    if (!address) throw new NotFoundException('Adres bulunamadı.');
    return address;
  }

  create(userId: number, input: AddressInput) {
    return this.prisma.$transaction(async (tx) => {
      await this.lockAccount(tx, userId);
      const count = await tx.address.count({ where: { userId } });
      if (count >= 20)
        throw new ConflictException('En fazla 20 adres kaydedebilirsin.');
      const { isSelected: requestedSelection, ...fields } = input;
      const isSelected = count === 0 || requestedSelection === true;
      if (isSelected)
        await tx.address.updateMany({
          where: { userId, isSelected: true },
          data: { isSelected: false },
        });
      return tx.address.create({
        data: { ...fields, userId, isSelected },
        select: addressFields,
      });
    });
  }

  update(userId: number, id: number, input: AddressInput) {
    return this.prisma.$transaction(async (tx) => {
      await this.lockAccount(tx, userId);
      const address = await this.ownedAddress(tx, userId, id);
      const { isSelected: requestedSelection, ...fields } = input;
      if (requestedSelection === true) {
        await tx.address.updateMany({
          where: { userId, isSelected: true },
          data: { isSelected: false },
        });
      }
      return tx.address.update({
        where: { id, userId },
        data: {
          ...fields,
          isSelected: requestedSelection === true || address.isSelected,
        },
        select: addressFields,
      });
    });
  }

  select(userId: number, id: number) {
    return this.prisma.$transaction(async (tx) => {
      await this.lockAccount(tx, userId);
      await this.ownedAddress(tx, userId, id);
      await tx.address.updateMany({
        where: { userId, isSelected: true },
        data: { isSelected: false },
      });
      return tx.address.update({
        where: { id, userId },
        data: { isSelected: true },
        select: addressFields,
      });
    });
  }

  remove(userId: number, id: number) {
    return this.prisma.$transaction(async (tx) => {
      await this.lockAccount(tx, userId);
      const address = await this.ownedAddress(tx, userId, id);
      await tx.address.delete({ where: { id, userId } });
      if (address.isSelected) {
        const next = await tx.address.findFirst({
          where: { userId },
          orderBy: { id: 'asc' },
          select: { id: true },
        });
        if (next)
          await tx.address.update({
            where: { id: next.id, userId },
            data: { isSelected: true },
          });
      }
    });
  }
}
