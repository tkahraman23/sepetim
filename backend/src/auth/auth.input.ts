import { BadRequestException } from '@nestjs/common';

export type RegistrationInput = {
  name: string;
  email: string;
  password: string;
};
export type LoginInput = { email: string; password: string };
export type ChangePasswordInput = {
  currentPassword: string;
  newPassword: string;
};
export type ResetPasswordInput = { token: string; newPassword: string };

const newPasswordMinimum = 8;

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

function readName(value: unknown): string {
  const name = typeof value === 'string' ? value.trim() : '';
  if (name.length < 2 || name.length > 100 || name.includes('\0')) {
    throw new BadRequestException(
      'Ad soyad 2 ile 100 karakter arasında olmalı.',
    );
  }
  return name;
}

export function parseRegistration(body: unknown): RegistrationInput {
  const record = readObject(body, ['name', 'email', 'password']);
  return {
    name: readName(record.name),
    email: readEmail(record.email),
    password: readPassword(record.password, newPasswordMinimum),
  };
}

export function parseLogin(body: unknown): LoginInput {
  const record = readObject(body, ['email', 'password']);
  return {
    email: readEmail(record.email),
    password: readPassword(record.password, 1),
  };
}

export function parseProfile(body: unknown): string {
  return readName(readObject(body, ['name']).name);
}

export function parseForgotPassword(body: unknown): string {
  return readEmail(readObject(body, ['email']).email);
}

export function parseChangePassword(body: unknown): ChangePasswordInput {
  const record = readObject(body, ['currentPassword', 'newPassword']);
  return {
    currentPassword: readPassword(record.currentPassword, 1),
    newPassword: readPassword(record.newPassword, newPasswordMinimum),
  };
}

export function parseResetPassword(body: unknown): ResetPasswordInput {
  const record = readObject(body, ['token', 'newPassword']);
  const token = record.token;
  if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{43}$/u.test(token)) {
    throw new BadRequestException(
      'Parola sıfırlama bağlantısı geçersiz veya süresi dolmuş.',
    );
  }
  return {
    token,
    newPassword: readPassword(record.newPassword, newPasswordMinimum),
  };
}
