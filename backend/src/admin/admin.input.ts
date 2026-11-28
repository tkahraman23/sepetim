import { BadRequestException } from '@nestjs/common';

const maxInt = 2_147_483_647;
function invalid(message = 'Gönderilen bilgiler geçersiz.'): never {
  throw new BadRequestException(message);
}
function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function body(value: unknown, allowed: string[]): Record<string, unknown> {
  if (
    !record(value) ||
    Object.keys(value).some((key) => !allowed.includes(key))
  )
    return invalid('Desteklenmeyen alan gönderildi.');
  return value;
}
function text(
  value: unknown,
  max: number,
  nullable = false,
  multiline = false,
): string | null {
  if (value === undefined || value === null) {
    if (nullable) return null;
    return invalid('Metin alanı gerekli.');
  }
  if (typeof value !== 'string') return invalid('Metin alanı geçersiz.');
  const normalized = value.normalize('NFC').replace(/\r\n?/g, '\n').trim();
  if (normalized.length === 0) {
    if (nullable) return null;
    return invalid('Bu alan boş bırakılamaz.');
  }
  let hasControl = false;
  for (const character of normalized) {
    const code = character.charCodeAt(0);
    if (
      code === 127 ||
      (code < 32 && (!multiline || (code !== 9 && code !== 10)))
    ) {
      hasControl = true;
      break;
    }
  }
  if (normalized.length > max || hasControl) {
    return invalid('Metin uzunluğu veya karakterleri geçersiz.');
  }
  return normalized;
}
export function parseAdminId(value: unknown): number {
  if (
    typeof value !== 'string' ||
    !/^[1-9]\d{0,9}$/u.test(value) ||
    Number(value) > maxInt
  )
    return invalid('Geçerli bir kayıt kimliği gönder.');
  return Number(value);
}
function positiveInt(value: unknown): number {
  if (
    typeof value !== 'number' ||
    !Number.isInteger(value) ||
    value < 1 ||
    value > maxInt
  )
    return invalid('Adet ve kimlik pozitif tam sayı olmalı.');
  return value;
}
export function parseMoney(value: unknown, nullable = false): string | null {
  if (value === null && nullable) return null;
  if (
    typeof value !== 'string' ||
    !/^(?:0|[1-9]\d{0,7})(?:\.\d{1,2})?$/u.test(value)
  )
    return invalid(
      'Fiyat 0–99999999.99 arasında, en fazla iki ondalıklı bir metin olmalı.',
    );
  const [whole, fraction = ''] = value.split('.');
  return whole + '.' + fraction.padEnd(2, '0');
}
function slug(value: unknown, max: number): string {
  if (
    typeof value !== 'string' ||
    value.length > max ||
    !/^[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(value)
  )
    return invalid('Bağlantı adı küçük harf, rakam ve tirelerden oluşmalı.');
  return value;
}
function active(value: unknown): boolean {
  if (typeof value !== 'boolean')
    return invalid('Aktiflik alanı doğru/yanlış olmalı.');
  return value;
}
export type ProductCreateInput = {
  name: string;
  slug: string;
  description: string | null;
  price: string;
  purchasePrice: string | null;
  categoryId: number;
  isActive: boolean;
};
export type ProductUpdateInput = Partial<Omit<ProductCreateInput, 'slug'>>;
export function parseProductCreate(value: unknown): ProductCreateInput {
  const input = body(value, [
    'name',
    'slug',
    'description',
    'price',
    'purchasePrice',
    'categoryId',
    'isActive',
  ]);
  return {
    name: text(input.name, 150)!,
    slug: slug(input.slug, 180),
    description: text(input.description, 4000, true, true),
    price: parseMoney(input.price)!,
    purchasePrice:
      input.purchasePrice === undefined
        ? null
        : parseMoney(input.purchasePrice, true),
    categoryId: positiveInt(input.categoryId),
    isActive: input.isActive === undefined ? true : active(input.isActive),
  };
}
export function parseProductUpdate(value: unknown): ProductUpdateInput {
  const input = body(value, [
    'name',
    'description',
    'price',
    'purchasePrice',
    'categoryId',
    'isActive',
  ]);
  if (Object.keys(input).length === 0) return invalid('En az bir alan gönder.');
  const result: ProductUpdateInput = {};
  if ('name' in input) result.name = text(input.name, 150)!;
  if ('description' in input)
    result.description = text(input.description, 4000, true, true);
  if ('price' in input) result.price = parseMoney(input.price)!;
  if ('purchasePrice' in input)
    result.purchasePrice = parseMoney(input.purchasePrice, true);
  if ('categoryId' in input) result.categoryId = positiveInt(input.categoryId);
  if ('isActive' in input) result.isActive = active(input.isActive);
  return result;
}
export function parseCategoryCreate(value: unknown) {
  const input = body(value, ['name', 'slug']);
  return { name: text(input.name, 100)!, slug: slug(input.slug, 120) };
}
export function parseCategoryUpdate(value: unknown) {
  const input = body(value, ['name']);
  if (!('name' in input)) return invalid('Kategori adı gerekli.');
  return { name: text(input.name, 100)! };
}
export type StockReceiptInput = {
  quantity: number;
  unitCost: string;
  supplier: string | null;
  note: string | null;
};
export function parseStockReceipt(value: unknown): StockReceiptInput {
  const input = body(value, ['quantity', 'unitCost', 'supplier', 'note']);
  return {
    quantity: positiveInt(input.quantity),
    unitCost: parseMoney(input.unitCost)!,
    supplier: text(input.supplier, 150, true),
    note: text(input.note, 500, true, true),
  };
}
