import { BadRequestException } from '@nestjs/common';

const MAX_INT = 2_147_483_647;
const uuidV4 =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const uuid =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export interface OrderInput {
  addressId: number;
  cartVersion?: string;
  items: Array<{ productId: number; quantity: number }>;
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function positiveInteger(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value > 0 &&
    value <= MAX_INT
  );
}

export function parseOrderInput(body: unknown): OrderInput {
  if (
    !record(body) ||
    Object.keys(body).some(
      (key) => !['addressId', 'items', 'cartVersion'].includes(key),
    ) ||
    !positiveInteger(body.addressId) ||
    (body.cartVersion !== undefined &&
      (typeof body.cartVersion !== 'string' ||
        !/^(?:0|[1-9]\d{0,18})$/u.test(body.cartVersion))) ||
    !Array.isArray(body.items) ||
    body.items.length === 0 ||
    body.items.length > 100
  ) {
    throw new BadRequestException(
      'Geçerli bir teslimat adresi ve 1–100 ürün seçmelisin.',
    );
  }
  const seen = new Set<number>();
  const items = body.items.map((item: unknown) => {
    if (
      !record(item) ||
      Object.keys(item).some(
        (key) => !['productId', 'quantity'].includes(key),
      ) ||
      !positiveInteger(item.productId) ||
      !positiveInteger(item.quantity) ||
      seen.has(item.productId)
    ) {
      throw new BadRequestException(
        'Ürünler tekil olmalı; ürün kimliği ve adet pozitif tam sayı olmalı.',
      );
    }
    seen.add(item.productId);
    return { productId: item.productId, quantity: item.quantity };
  });
  items.sort((a, b) => a.productId - b.productId);
  return {
    addressId: body.addressId,
    items,
    ...(body.cartVersion === undefined
      ? {}
      : { cartVersion: body.cartVersion }),
  };
}

export function parseIdempotencyKey(value: unknown): string {
  if (typeof value !== 'string' || !uuidV4.test(value)) {
    throw new BadRequestException(
      'Idempotency-Key başlığında geçerli bir UUID v4 gerekli.',
    );
  }
  return value.toLowerCase();
}

export function parseOrderId(value: string): string {
  if (!uuid.test(value))
    throw new BadRequestException('Sipariş kimliği geçersiz.');
  return value.toLowerCase();
}

export type PaymentOutcomeInput = 'APPROVED' | 'DECLINED';

export function parsePaymentInput(body: unknown): PaymentOutcomeInput {
  if (
    !record(body) ||
    Object.keys(body).length !== 1 ||
    (body.outcome !== 'APPROVED' && body.outcome !== 'DECLINED')
  ) {
    throw new BadRequestException(
      'Demo ödeme sonucu APPROVED veya DECLINED olmalı; başka alan gönderilmemeli.',
    );
  }
  return body.outcome;
}

export function validateEmptyPaymentBody(body: unknown): void {
  if (body !== undefined && (!record(body) || Object.keys(body).length !== 0)) {
    throw new BadRequestException('Bu işlemde ek ödeme alanı gönderilmemeli.');
  }
}

export function parseCallbackToken(body: unknown): string {
  if (
    !record(body) ||
    Object.keys(body).length !== 1 ||
    typeof body.token !== 'string' ||
    !/^[A-Za-z0-9_-]{8,256}$/.test(body.token)
  ) {
    throw new BadRequestException('Ödeme dönüş bilgisi geçersiz.');
  }
  return body.token;
}
