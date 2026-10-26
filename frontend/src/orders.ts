import type { CartItem } from './cart.ts'

export type DeliveryAddress = {
  id: number
  title: string
  recipientName: string
  phone: string
  city: string
  district: string
  neighborhood: string
  addressLine: string
  postalCode: string | null
}

export type AddressSelection = {
  status: 'loading' | 'ready' | 'error' | 'denied'
  address: DeliveryAddress | null
}

export type OrderItemInput = { productId: number; quantity: number }
export type OrderPayload = { addressId: number; items: OrderItemInput[] }
export type OrderAttempt = { key: string; body: OrderPayload }
export type Order = {
  id: string
  status: 'PENDING_PAYMENT' | 'PAID' | 'PAYMENT_FAILED' | 'CANCELLED'
  currency: 'TRY'
  totalAmount: string
  createdAt: string
  payment: {
    id: string
    status: 'SUCCEEDED' | 'FAILED'
    method: 'SIMULATION' | 'IYZICO_SANDBOX'
    amount: string
    currency: 'TRY'
    processedAt: string
  } | null
  deliveryAddress: DeliveryAddress
  items: {
    productId: number | null
    name: string
    slug: string
    quantity: number
    unitPrice: string
    lineTotal: string
  }[]
}

export function orderPayload(
  items: CartItem[],
  addressId: number,
): OrderPayload {
  if (!Number.isSafeInteger(addressId) || addressId < 1)
    throw new Error('Bir teslimat adresi seç.')
  if (items.length === 0)
    throw new Error('Sipariş oluşturmak için sepete ürün ekle.')
  if (items.length > 100)
    throw new Error('Bir siparişte en fazla 100 farklı ürün bulunabilir.')
  const ids = new Set<number>()
  const snapshot = items.map(({ product, quantity }) => {
    if (
      !Number.isSafeInteger(product.id) ||
      product.id < 1 ||
      !Number.isSafeInteger(quantity) ||
      quantity < 1 ||
      quantity > 2_147_483_647 ||
      ids.has(product.id)
    )
      throw new Error('Sepet bilgileri geçersiz. Sepeti yeniden yükle.')
    ids.add(product.id)
    return { productId: product.id, quantity }
  })
  return { addressId, items: snapshot }
}

export function consumeOrderedItems(
  items: CartItem[],
  ordered: OrderItemInput[],
): CartItem[] {
  const quantities = new Map(
    ordered.map((item) => [item.productId, item.quantity]),
  )
  let changed = false
  const remaining = items.flatMap((item) => {
    const purchased = quantities.get(item.product.id)
    if (purchased === undefined) return [item]
    changed = true
    const quantity = item.quantity - purchased
    return quantity > 0 ? [{ ...item, quantity }] : []
  })
  return changed ? remaining : items
}

export function orderStatusLabel(status: Order['status']): string {
  return {
    PENDING_PAYMENT: 'Ödeme bekliyor',
    PAID: 'Ödendi',
    PAYMENT_FAILED: 'Ödeme başarısız',
    CANCELLED: 'İptal edildi',
  }[status]
}

export function pendingOrderStorageKey(userId: number): string {
  return `sepetim:order-attempt:v1:user:${userId}`
}

export function parsePendingOrder(raw: string | null): OrderAttempt | null {
  if (raw === null) return null
  const value: unknown = JSON.parse(raw)
  if (
    typeof value !== 'object' ||
    value === null ||
    !('key' in value) ||
    !('body' in value) ||
    typeof value.key !== 'string' ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(
      value.key,
    ) ||
    typeof value.body !== 'object' ||
    value.body === null ||
    !('addressId' in value.body) ||
    !('items' in value.body) ||
    !Number.isSafeInteger(value.body.addressId) ||
    typeof value.body.addressId !== 'number' ||
    value.body.addressId < 1 ||
    !Array.isArray(value.body.items) ||
    value.body.items.length === 0 ||
    value.body.items.length > 100
  )
    throw new Error('Kaydedilmiş sipariş isteği geçersiz.')
  const ids = new Set<number>()
  const items = value.body.items.map((item: unknown) => {
    if (
      typeof item !== 'object' ||
      item === null ||
      !('productId' in item) ||
      !('quantity' in item) ||
      typeof item.productId !== 'number' ||
      !Number.isSafeInteger(item.productId) ||
      item.productId < 1 ||
      typeof item.quantity !== 'number' ||
      !Number.isSafeInteger(item.quantity) ||
      item.quantity < 1 ||
      item.quantity > 2_147_483_647 ||
      ids.has(item.productId)
    )
      throw new Error('Kaydedilmiş sipariş isteği geçersiz.')
    ids.add(item.productId)
    return { productId: item.productId, quantity: item.quantity }
  })
  return { key: value.key, body: { addressId: value.body.addressId, items } }
}

export function restorePendingOrder(userId: number): {
  attempt: OrderAttempt | null
  error: string
} {
  try {
    return {
      attempt: parsePendingOrder(
        localStorage.getItem(pendingOrderStorageKey(userId)),
      ),
      error: '',
    }
  } catch {
    return {
      attempt: null,
      error:
        'Kaydedilmiş sipariş isteği okunamadı. Yeni işlem oluşturmadan önce Siparişlerim bölümünü kontrol et; tarayıcı kaydı sorunu çözülene kadar sipariş oluşturulamaz.',
    }
  }
}

export type IyzicoAttempt = { orderId: string; key: string }
export type IyzicoConfig = {
  provider: 'IYZICO_SANDBOX'
  configured: boolean
  message: string
}
export type IyzicoCheckout = {
  orderId: string
  status: 'READY' | 'INITIALIZING' | 'UNKNOWN' | 'COMPLETED'
  paymentPageUrl: string | null
  expiresAt: string | null
  order: Order
  message?: string | null
}

export function pendingIyzicoStorageKey(userId: number): string {
  return `sepetim:iyzico-attempt:v1:user:${userId}`
}

const uuid =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu
const uuidV4 =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu

export function parsePendingIyzico(raw: string | null): IyzicoAttempt | null {
  if (raw === null) return null
  const value: unknown = JSON.parse(raw)
  if (
    typeof value !== 'object' ||
    value === null ||
    !('orderId' in value) ||
    !('key' in value) ||
    typeof value.orderId !== 'string' ||
    !uuid.test(value.orderId) ||
    typeof value.key !== 'string' ||
    !uuidV4.test(value.key)
  )
    throw new Error('Kaydedilmiş test ödeme isteği geçersiz.')
  return { orderId: value.orderId, key: value.key }
}

export function restorePendingIyzico(userId: number): {
  attempt: IyzicoAttempt | null
  error: string
} {
  try {
    return {
      attempt: parsePendingIyzico(
        localStorage.getItem(pendingIyzicoStorageKey(userId)),
      ),
      error: '',
    }
  } catch {
    return {
      attempt: null,
      error:
        'Kaydedilmiş iyzico test ödeme isteği okunamadı. İşlem kaydını yeniden oku ve siparişlerinin durumunu kontrol et.',
    }
  }
}

export function safeIyzicoUrl(value: string | null): string | null {
  if (
    value === null ||
    !value.startsWith('https://') ||
    [...value].some(
      (character) =>
        character.charCodeAt(0) <= 32 ||
        character.charCodeAt(0) === 127 ||
        character === '\\',
    )
  )
    return null
  try {
    const url = new URL(value)
    if (
      url.protocol !== 'https:' ||
      url.username ||
      url.password ||
      url.port ||
      (url.hostname !== 'sandbox-cpp.iyzipay.com' &&
        url.hostname !== 'sandbox-api.iyzipay.com')
    )
      return null
    return url.href
  } catch {
    return null
  }
}

export function paymentReturn(search: string): {
  orderId: string | null
  hasReturn: boolean
  cleanedSearch: string
} {
  const params = new URLSearchParams(search)
  const values = params.getAll('paymentOrderId')
  const orderId = values.length === 1 && uuid.test(values[0]) ? values[0] : null
  params.delete('paymentOrderId')
  const rest = params.toString()
  return {
    orderId,
    hasReturn: values.length > 0,
    cleanedSearch: rest ? `?${rest}` : '',
  }
}

export function isTerminalOrder(order: Pick<Order, 'status'>): boolean {
  return (
    order.status === 'PAID' ||
    order.status === 'PAYMENT_FAILED' ||
    order.status === 'CANCELLED'
  )
}
