export type AdminCategory = {
  id: number
  name: string
  slug: string
  productCount: number
}
export type AdminProduct = {
  id: number
  name: string
  slug: string
  description: string | null
  imageUrl: string | null
  price: string
  purchasePrice: string | null
  stock: number
  isActive: boolean
  category: { id: number; name: string; slug: string }
}
export type ProductMetadata = {
  name: string
  description: string | null
  price: string
  purchasePrice: string | null
  categoryId: number
  isActive: boolean
}
export type ProductCreateInput = ProductMetadata & { slug: string }
export type StockReceiptBody = {
  quantity: number
  unitCost: string
  supplier: string | null
  note: string | null
}
export type StockReceiptAttempt = {
  productId: number
  key: string
  body: StockReceiptBody
}
export type StockReceipt = {
  id: string
  productId: number
  productName: string
  productSlug: string
  quantity: number
  unitCost: string
  totalCost: string
  stockBefore: number
  stockAfter: number
  supplier: string | null
  note: string | null
  createdBy: { id: number | null; name: string }
  createdAt: string
}

export function catalogSlug(value: string, maxLength = 180): string {
  return value
    .trim()
    .replace(/[İIı]/gu, 'i')
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, '-')
    .replace(/^-+|-+$/gu, '')
    .slice(0, maxLength)
    .replace(/-+$/u, '')
}

export function catalogPrice(value: string): string {
  const normalized = value
    .trim()
    .replace(',', '.')
    .replace(/^0+(?=\d)/u, '')
  if (!/^(?:0|[1-9]\d{0,7})(?:\.\d{1,2})?$/u.test(normalized)) {
    throw new Error(
      'Tutar 0–99.999.999,99 arasında ve en fazla iki ondalıklı olmalı.',
    )
  }
  const [lira, kurus = ''] = normalized.split('.')
  return `${lira}.${kurus.padEnd(2, '0')}`
}

export function stockQuantity(value: string): number {
  if (!/^\d{1,10}$/u.test(value.trim()))
    throw new Error('Adet pozitif tam sayı olmalı.')
  const quantity = Number(value.trim())
  if (
    !Number.isSafeInteger(quantity) ||
    quantity < 1 ||
    quantity > 2_147_483_647
  )
    throw new Error('Adet 1–2.147.483.647 arasında olmalı.')
  return quantity
}

export function productMetadataChanges(
  product: AdminProduct,
  next: ProductMetadata,
): Partial<ProductMetadata> {
  const result: Partial<ProductMetadata> = {}
  if (next.name !== product.name) result.name = next.name
  if (next.description !== product.description)
    result.description = next.description
  if (next.price !== catalogPrice(product.price)) result.price = next.price
  if (
    next.purchasePrice !==
    (product.purchasePrice === null
      ? null
      : catalogPrice(product.purchasePrice))
  )
    result.purchasePrice = next.purchasePrice
  if (next.categoryId !== product.category.id)
    result.categoryId = next.categoryId
  if (next.isActive !== product.isActive) result.isActive = next.isActive
  return result
}

export function stockReceiptStorageKey(adminId: number): string {
  return `sepetim:stock-receipt-attempt:v1:admin:${adminId}`
}

export function parseStockReceiptAttempt(
  raw: string | null,
): StockReceiptAttempt | null {
  if (raw === null) return null
  const value: unknown = JSON.parse(raw)
  if (
    typeof value !== 'object' ||
    value === null ||
    !('productId' in value) ||
    !('key' in value) ||
    !('body' in value) ||
    typeof value.productId !== 'number' ||
    !Number.isSafeInteger(value.productId) ||
    value.productId < 1 ||
    value.productId > 2_147_483_647 ||
    typeof value.key !== 'string' ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(
      value.key,
    ) ||
    typeof value.body !== 'object' ||
    value.body === null ||
    !('quantity' in value.body) ||
    !('unitCost' in value.body) ||
    !('supplier' in value.body) ||
    !('note' in value.body)
  )
    throw new Error('Bekleyen stok girişi okunamadı.')
  const body = value.body
  if (
    typeof body.quantity !== 'number' ||
    !Number.isSafeInteger(body.quantity) ||
    body.quantity < 1 ||
    body.quantity > 2_147_483_647 ||
    typeof body.unitCost !== 'string' ||
    catalogPrice(body.unitCost) !== body.unitCost ||
    (body.supplier !== null &&
      (typeof body.supplier !== 'string' || body.supplier.length > 150)) ||
    (body.note !== null &&
      (typeof body.note !== 'string' || body.note.length > 500))
  )
    throw new Error('Bekleyen stok girişi okunamadı.')
  return {
    productId: value.productId,
    key: value.key,
    body: {
      quantity: body.quantity,
      unitCost: body.unitCost,
      supplier: body.supplier,
      note: body.note,
    },
  }
}

export function restoreStockReceipt(adminId: number): {
  attempt: StockReceiptAttempt | null
  error: string
} {
  try {
    return {
      attempt: parseStockReceiptAttempt(
        localStorage.getItem(stockReceiptStorageKey(adminId)),
      ),
      error: '',
    }
  } catch {
    return {
      attempt: null,
      error:
        'Bekleyen stok girişinin tarayıcı kaydı okunamadı. Yeni stok girişi yapmadan önce işlem kaydını yeniden oku.',
    }
  }
}
