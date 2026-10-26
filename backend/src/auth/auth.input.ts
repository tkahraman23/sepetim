import { BadRequestException } from '@nestjs/common';

export type RegistrationInput = {
  name: string;
  email: string;
  password: string;
};
export type LoginInput = { email: string; password: string };

function readObject(body: unknown, allowed: string[]): Record<string, unknown> {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw new BadRequestException('Geçerli bir JSON nesnesi gönder.');
  }
  const record = body as Record<string, unknown>;
  if (Object.keys(record).some((key) => !allowed.includes(key))) {
    throw new BadRequestException('İstek izin verilmeyen alanlar içeriyor.');
  }
  return record;
}

function readEmail(value: unknown): string {
  if (typeof value !== 'string') {
    throw new BadRequestException('Geçerli bir e-posta adresi gir.');
  }
  const email = value.trim().normalize('NFC').toLowerCase();
  if (
    email.length > 254 ||
    email.includes('\0') ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(email)
  ) {
    throw new BadRequestException('Geçerli bir e-posta adresi gir.');
  }
  return email;
}

function readPassword(value: unknown, minimum: number): string {
  if (typeof value !== 'string' || value.includes('\0')) {
    throw new BadRequestException('Geçerli bir parola gir.');
  }
  const length = Array.from(value).length;
  if (length < minimum || length > 128) {
    throw new BadRequestException(
      `Parola ${minimum} ile 128 karakter arasında olmalı.`,
    );
  }
  return value;
}

export function parseRegistration(body: unknown): RegistrationInput {
  const record = readObject(body, ['name', 'email', 'password']);
  if (typeof record.name !== 'string') {
    throw new BadRequestException(
      'Ad soyad 2 ile 100 karakter arasında olmalı.',
    );
  }
  const name = record.name.trim();
  if (name.length < 2 || name.length > 100 || name.includes('\0')) {
    throw new BadRequestException(
      'Ad soyad 2 ile 100 karakter arasında olmalı.',
    );
  }
  return {
    name,
    email: readEmail(record.email),
    password: readPassword(record.password, 15),
  };
}

export function parseLogin(body: unknown): LoginInput {
  const record = readObject(body, ['email', 'password']);
  return {
    email: readEmail(record.email),
    password: readPassword(record.password, 1),
  };
}
