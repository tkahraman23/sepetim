import { BadRequestException } from '@nestjs/common';

export type AddressInput = {
  title: string;
  recipientName: string;
  phone: string;
  city: string;
  district: string;
  neighborhood: string;
  addressLine: string;
  postalCode: string | null;
  isSelected?: boolean;
};

function text(
  value: unknown,
  label: string,
  min: number,
  max: number,
  multiline = false,
): string {
  if (typeof value !== 'string')
    throw new BadRequestException(`${label} bir metin olmalı.`);
  const normalized = value.trim().normalize('NFC').replace(/\r\n?/gu, '\n');
  let hasControls = false;
  for (const character of normalized) {
    const code = character.charCodeAt(0);
    if (
      (code < 32 || code === 127) &&
      !(multiline && (code === 9 || code === 10))
    ) {
      hasControls = true;
      break;
    }
  }
  if (normalized.length < min || normalized.length > max || hasControls) {
    throw new BadRequestException(
      `${label}, ${min}–${max} karakter arasında olmalı ve geçersiz karakter içermemeli.`,
    );
  }
  return normalized;
}

function phoneNumber(value: unknown): string {
  const raw = text(value, 'Telefon', 10, 24);
  if (!/^[+\d ()-]+$/u.test(raw))
    throw new BadRequestException('Geçerli bir Türkiye telefon numarası gir.');
  const compact = raw.replace(/[ ()-]/gu, '');
  if (/^0[1-9]\d{9}$/u.test(compact)) return `+90${compact.slice(1)}`;
  if (/^[1-9]\d{9}$/u.test(compact)) return `+90${compact}`;
  if (/^\+90[1-9]\d{9}$/u.test(compact)) return compact;
  throw new BadRequestException(
    'Telefonu 05xx xxx xx xx veya +90 biçiminde gir.',
  );
}

export function parseAddressInput(body: unknown): AddressInput {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw new BadRequestException('Geçerli bir adres gönder.');
  }
  const allowed = [
    'title',
    'recipientName',
    'phone',
    'city',
    'district',
    'neighborhood',
    'addressLine',
    'postalCode',
    'isSelected',
  ];
  if (Object.keys(body).some((key) => !allowed.includes(key))) {
    throw new BadRequestException(
      'Adres yalnızca izin verilen alanları içermeli.',
    );
  }
  const data = body as Record<string, unknown>;
  if (data.isSelected !== undefined && typeof data.isSelected !== 'boolean') {
    throw new BadRequestException('isSelected doğru veya yanlış olmalı.');
  }
  let postalCode: string | null = null;
  if (data.postalCode !== undefined && data.postalCode !== null) {
    if (typeof data.postalCode !== 'string')
      throw new BadRequestException('Posta kodu beş rakam olmalı.');
    postalCode = data.postalCode.trim() || null;
    if (postalCode !== null && !/^\d{5}$/u.test(postalCode)) {
      throw new BadRequestException('Posta kodu beş rakam olmalı.');
    }
  }
  return {
    title: text(data.title, 'Adres başlığı', 2, 40),
    recipientName: text(data.recipientName, 'Alıcı adı', 2, 100),
    phone: phoneNumber(data.phone),
    city: text(data.city, 'İl', 2, 80),
    district: text(data.district, 'İlçe', 2, 80),
    neighborhood: text(data.neighborhood, 'Mahalle', 2, 100),
    addressLine: text(data.addressLine, 'Açık adres', 10, 500, true),
    postalCode,
    ...(typeof data.isSelected === 'boolean'
      ? { isSelected: data.isSelected }
      : {}),
  };
}

export function parseAddressId(value: string): number {
  if (!/^[1-9]\d{0,9}$/u.test(value) || Number(value) > 2_147_483_647) {
    throw new BadRequestException('Geçerli bir adres kimliği gönder.');
  }
  return Number(value);
}

export function validateSelectionBody(body: unknown): void {
  if (body === undefined) return;
  if (
    typeof body !== 'object' ||
    body === null ||
    Array.isArray(body) ||
    Object.keys(body).length > 0
  ) {
    throw new BadRequestException('Adres seçimi için ek alan gönderme.');
  }
}
