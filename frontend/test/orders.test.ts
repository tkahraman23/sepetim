import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  consumeOrderedItems,
  orderPayload,
  parsePendingOrder,
  pendingOrderStorageKey,
  parsePendingIyzico,
  pendingIyzicoStorageKey,
  safeIyzicoUrl,
  paymentReturn,
  isTerminalOrder,
} from '../src/orders.ts'
import type { CartItem } from '../src/cart.ts'

const milk = { id: 1, name: 'Süt', slug: 'sut', price: '49.90', stock: 10 }
const yogurt = {
  id: 2,
  name: 'Yoğurt',
  slug: 'yogurt',
  price: '89.90',
  stock: 10,
}

test('order payload snapshots only trusted identifiers and quantities', () => {
  const items = [{ product: milk, quantity: 2 }]
  const payload = orderPayload(items, 4)
  items[0].quantity = 9
  assert.deepEqual(payload, {
    addressId: 4,
    items: [{ productId: 1, quantity: 2 }],
  })
  assert.equal('price' in payload.items[0], false)
  assert.equal('userId' in payload, false)
})

test('order payload rejects empty carts, duplicates and invalid quantities', () => {
  assert.throws(() => orderPayload([], 4))
  assert.throws(() => orderPayload([{ product: milk, quantity: 1 }], 0))
  for (const quantity of [0, -1, 1.5, 2_147_483_648]) {
    assert.throws(() => orderPayload([{ product: milk, quantity }], 4))
  }
  assert.throws(() =>
    orderPayload(
      [
        { product: milk, quantity: 1 },
        { product: milk, quantity: 2 },
      ],
      4,
    ),
  )
  assert.throws(() =>
    orderPayload(
      Array.from({ length: 101 }, (_, index) => ({
        product: { ...milk, id: index + 1 },
        quantity: 1,
      })),
      4,
    ),
  )
})

test('successful order consumes only snapshot quantities and preserves unrelated additions', () => {
  const items: CartItem[] = [
    { product: milk, quantity: 5 },
    { product: yogurt, quantity: 2 },
  ]
  const remaining = consumeOrderedItems(items, [{ productId: 1, quantity: 3 }])
  assert.deepEqual(remaining, [{ product: milk, quantity: 2 }, items[1]])
  assert.equal(remaining[1], items[1])
  assert.equal(items[0].quantity, 5)
})

test('successful order removes purchased rows without making negative quantities', () => {
  const items: CartItem[] = [{ product: milk, quantity: 2 }]
  assert.deepEqual(
    consumeOrderedItems(items, [{ productId: 1, quantity: 2 }]),
    [],
  )
  assert.deepEqual(
    consumeOrderedItems(items, [{ productId: 1, quantity: 3 }]),
    [],
  )
  assert.equal(
    consumeOrderedItems(items, [{ productId: 2, quantity: 1 }]),
    items,
  )
})

test('pending order survives storage round trips with the same key and frozen body', () => {
  const attempt = {
    key: '12345678-1234-4234-9234-123456789abc',
    body: { addressId: 4, items: [{ productId: 1, quantity: 2 }] },
  }
  assert.deepEqual(parsePendingOrder(JSON.stringify(attempt)), attempt)
  assert.equal(parsePendingOrder(null), null)
  assert.notEqual(pendingOrderStorageKey(1), pendingOrderStorageKey(2))
})

test('pending order parser rejects malformed keys, empty items and duplicated products', () => {
  const attempt = {
    key: '12345678-1234-4234-9234-123456789abc',
    body: { addressId: 4, items: [{ productId: 1, quantity: 2 }] },
  }
  assert.throws(() => parsePendingOrder('{'))
  assert.throws(() =>
    parsePendingOrder(JSON.stringify({ ...attempt, key: 'bad-key' })),
  )
  assert.throws(() =>
    parsePendingOrder(
      JSON.stringify({ ...attempt, body: { addressId: 4, items: [] } }),
    ),
  )
  assert.throws(() =>
    parsePendingOrder(
      JSON.stringify({
        ...attempt,
        body: {
          addressId: 4,
          items: [
            { productId: 1, quantity: 2 },
            { productId: 1, quantity: 1 },
          ],
        },
      }),
    ),
  )
})

test('sandbox intent preserves order and initialization key across reloads per account', () => {
  const attempt = {
    orderId: '12345678-1234-4234-9234-123456789abc',
    key: '87654321-1234-4234-a234-123456789abc',
  }
  assert.deepEqual(parsePendingIyzico(JSON.stringify(attempt)), attempt)
  assert.equal(parsePendingIyzico(null), null)
  assert.notEqual(pendingIyzicoStorageKey(1), pendingIyzicoStorageKey(2))
  assert.notEqual(pendingIyzicoStorageKey(1), pendingOrderStorageKey(1))
})

test('sandbox intent rejects malformed identifiers and non-v4 initialization keys', () => {
  const attempt = {
    orderId: '12345678-1234-4234-9234-123456789abc',
    key: '87654321-1234-4234-a234-123456789abc',
  }
  assert.throws(() => parsePendingIyzico('{'))
  assert.throws(() =>
    parsePendingIyzico(
      JSON.stringify({ ...attempt, orderId: '//evil.invalid' }),
    ),
  )
  assert.throws(() =>
    parsePendingIyzico(
      JSON.stringify({
        ...attempt,
        key: '87654321-1234-7234-a234-123456789abc',
      }),
    ),
  )
  assert.throws(() =>
    parsePendingIyzico(JSON.stringify({ orderId: attempt.orderId })),
  )
})

test('sandbox intent restores no card, checkout URL, outcome or amount data', () => {
  const attempt = {
    orderId: '12345678-1234-4234-9234-123456789abc',
    key: '87654321-1234-4234-a234-123456789abc',
  }
  assert.deepEqual(
    parsePendingIyzico(
      JSON.stringify({
        ...attempt,
        amount: '0.01',
        outcome: 'APPROVED',
        paymentPageUrl: 'https://evil.invalid',
        cardNumber: 'not-retained',
      }),
    ),
    attempt,
  )
})

test('checkout redirect permits only HTTPS URLs on the two exact sandbox hosts', () => {
  assert.equal(
    safeIyzicoUrl('https://sandbox-cpp.iyzipay.com/checkout?token=test'),
    'https://sandbox-cpp.iyzipay.com/checkout?token=test',
  )
  assert.equal(
    safeIyzicoUrl('https://sandbox-api.iyzipay.com/payment/test'),
    'https://sandbox-api.iyzipay.com/payment/test',
  )
  assert.equal(safeIyzicoUrl(null), null)
})

test('checkout redirect rejects phishing hosts, credentials, schemes, ports and obfuscated backslashes', () => {
  for (const value of [
    'http://sandbox-cpp.iyzipay.com/test',
    'https://sandbox-cpp.iyzipay.com.evil.invalid/test',
    'https://sandbox-cpp.iyzipay.com@evil.invalid/test',
    'https://user:password@sandbox-cpp.iyzipay.com/test',
    'https://sandbox-cpp.iyzipay.com:444/test',
    'https://api.iyzipay.com/test',
    '//sandbox-cpp.iyzipay.com/test',
    'javascript:alert(1)',
    'https://sandbox-cpp.iyzipay.com\\@evil.invalid/test',
    'https://sandbox-cpp.iyzipay.com/\n',
  ])
    assert.equal(safeIyzicoUrl(value), null, value)
})

test('payment return captures only a valid order UUID and strips that parameter while preserving unrelated query', () => {
  const id = '12345678-1234-4234-9234-123456789abc'
  assert.deepEqual(paymentReturn(`?paymentOrderId=${id}&view=orders`), {
    orderId: id,
    hasReturn: true,
    cleanedSearch: '?view=orders',
  })
  assert.deepEqual(paymentReturn('?view=orders'), {
    orderId: null,
    hasReturn: false,
    cleanedSearch: '?view=orders',
  })
})

test('payment return rejects duplicate, empty and invalid order parameters without trusting them as payment status', () => {
  const id = '12345678-1234-4234-9234-123456789abc'
  for (const query of [
    '?paymentOrderId=',
    '?paymentOrderId=PAID',
    '?paymentOrderId=https%3A%2F%2Fevil.invalid',
    `?paymentOrderId=${id}&paymentOrderId=${id}`,
  ]) {
    const result = paymentReturn(query)
    assert.equal(result.orderId, null)
    assert.equal(result.hasReturn, true)
    assert.equal(result.cleanedSearch, '')
  }
})

test('terminal orders are recognized so recovery never repeats their payment', () => {
  assert.equal(isTerminalOrder({ status: 'PENDING_PAYMENT' }), false)
  assert.equal(isTerminalOrder({ status: 'PAID' }), true)
  assert.equal(isTerminalOrder({ status: 'PAYMENT_FAILED' }), true)
  assert.equal(isTerminalOrder({ status: 'CANCELLED' }), true)
})
