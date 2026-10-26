import { ConflictException } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client.js';

export async function restoreOrderStock(
  tx: Prisma.TransactionClient,
  items: Array<{ productId: number | null; quantity: number }>,
): Promise<void> {
  const productIds = items.flatMap((item) =>
    item.productId === null ? [] : [item.productId],
  );
  if (productIds.length === 0) return;
  const products = await tx.$queryRaw<Array<{ id: number }>>(Prisma.sql`
    SELECT "id" FROM "products" WHERE "id" IN (${Prisma.join(productIds)})
    ORDER BY "id" FOR UPDATE
  `);
  const existingIds = new Set(products.map((product) => product.id));
  for (const item of [...items].sort(
    (a, b) => (a.productId ?? 0) - (b.productId ?? 0),
  )) {
    if (item.productId === null || !existingIds.has(item.productId)) continue;
    const restored = await tx.product.updateMany({
      where: {
        id: item.productId,
        stock: { lte: 2_147_483_647 - item.quantity },
      },
      data: { stock: { increment: item.quantity } },
    });
    if (restored.count !== 1)
      throw new ConflictException(
        'Stok iadesi tamamlanamadı; işlem kaydedilmedi. Stokları kontrol edip tekrar denemelisin.',
      );
  }
}
