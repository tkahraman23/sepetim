export type CartProduct = {
  id: number
  name: string
  slug: string
  price: string
  stock: number
}

export type CartItem = {
  product: CartProduct
  quantity: number
}

export type SavedCartItem = {
  slug: string
  quantity: number
}

export const CART_STORAGE_KEY = 'sepetim:cart:v1'

const currency = new Intl.NumberFormat('tr-TR', {
  style: 'currency',
  currency: 'TRY',
})

export function priceInCents(price: string): bigint {
  const [lira, kurus = ''] = price.split('.')
  return BigInt(lira) * 100n + BigInt(kurus.padEnd(2, '0'))
}

export function formatCents(cents: bigint): string {
  return currency.formatToParts(cents / 100n).map((part) => (
    part.type === 'fraction'
      ? (cents % 100n).toString().padStart(2, '0')
      : part.value
  )).join('')
}

export function parseSavedCart(raw: string | null): SavedCartItem[] {
  try {
    const value: unknown = JSON.parse(raw ?? '[]')
    if (!Array.isArray(value)) return []

    const quantities = new Map<string, number>()

    for (const item of value) {
      if (
        typeof item !== 'object' || item === null ||
        !('slug' in item) || !('quantity' in item)
      ) continue

      const { slug, quantity } = item

      if (
        typeof slug !== 'string' || !slug.trim() || slug.length > 180 ||
        typeof quantity !== 'number' || !Number.isSafeInteger(quantity) ||
        quantity < 1 || quantity > 2_147_483_647
      ) continue

      quantities.set(
        slug,
        Math.min((quantities.get(slug) ?? 0) + quantity, 2_147_483_647),
      )
    }

    return Array.from(quantities, ([slug, quantity]) => ({ slug, quantity }))
  } catch {
    return []
  }
}

export function addCartItem(items: CartItem[], product: CartProduct): CartItem[] {
  if (product.stock < 1) return items

  const existing = items.find((item) => item.product.id === product.id)
  if (!existing) return [...items, { product, quantity: 1 }]

  return items.map((item) => item.product.id === product.id
    ? { product, quantity: Math.min(item.quantity + 1, product.stock) }
    : item,
  )
}

export function changeCartQuantity(
  items: CartItem[],
  productId: number,
  change: -1 | 1,
): CartItem[] {
  return items.flatMap((item) => {
    if (item.product.id !== productId) return [item]

    const quantity = Math.min(item.quantity + change, item.product.stock)
    return quantity > 0 ? [{ ...item, quantity }] : []
  })
}

export function refreshCartProducts(
  items: CartItem[],
  products: CartProduct[],
): CartItem[] {
  const currentProducts = new Map(products.map((product) => [product.id, product]))
  let changed = false

  const updated = items.flatMap((item) => {
    const product = currentProducts.get(item.product.id)
    if (!product) return [item]

    const quantity = Math.min(item.quantity, product.stock)
    if (quantity < 1) {
      changed = true
      return []
    }

    if (
      quantity === item.quantity &&
      product.name === item.product.name &&
      product.slug === item.product.slug &&
      product.price === item.product.price &&
      product.stock === item.product.stock
    ) return [item]

    changed = true
    return [{ product, quantity }]
  })

  return changed ? updated : items
}
