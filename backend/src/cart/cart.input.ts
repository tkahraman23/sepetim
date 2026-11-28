import { BadRequestException } from '@nestjs/common';
import { parseIdempotencyKey } from '../orders/orders.input.js';

export const cartCapacity = 100;

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function positiveInteger(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value > 0 &&
    value <= 2_147_483_647
  );
}

export function parseCartChange(body: unknown) {
  if (
    !record(body) ||
    Object.keys(body).length !== 3 ||
    !positiveInteger(body.productId)
  )
    throw new BadRequestException('Sepet değişikliği geçersiz.');
  const operationId = parseIdempotencyKey(body.operationId);
  if (body.remove === true && !('delta' in body))
    return {
      productId: body.productId,
      operationId,
      action: 'remove',
    } as const;
  if ((body.delta === 1 || body.delta === -1) && !('remove' in body))
    return { productId: body.productId, operationId, action: body.delta };
  throw new BadRequestException('Sepet değişikliği geçersiz.');
}

export function parseCartImport(body: unknown) {
  if (
    !record(body) ||
    Object.keys(body).length !== 1 ||
    !Array.isArray(body.items) ||
    body.items.length === 0 ||
    body.items.length > cartCapacity
  )
    throw new BadRequestException('Aktarılacak sepet geçersiz.');
  const seen = new Set<string>();
  return body.items.map((item: unknown) => {
    if (
      !record(item) ||
      Object.keys(item).length !== 2 ||
      typeof item.slug !== 'string' ||
      !/^[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(item.slug) ||
      item.slug.length > 180 ||
      !positiveInteger(item.quantity) ||
      seen.has(item.slug)
    )
      throw new BadRequestException('Aktarılacak ürün veya adet geçersiz.');
    seen.add(item.slug);
    return { slug: item.slug, quantity: item.quantity };
  });
}
