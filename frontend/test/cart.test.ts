import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  addCartItem,
  changeCartQuantity,
  formatCents,
  parseSavedCart,
  priceInCents,
  refreshCartProducts,
} from '../src/cart.ts'
import type { CartItem, CartProduct } from '../src/cart.ts'

const milk: CartProduct = {
  id: 1,
  name: 'Süt',
  slug: 'sut',
  price: '49.9',
  stock: 3,
}

test('aynı ürün tek satırda artar ve hızlı eklemeler stoğu aşmaz', () => {
  let items: CartItem[] = []
  for (let count = 0; count < 20; count += 1) {
    items = addCartItem(items, milk)
  }
  assert.equal(items.length, 1)
  assert.equal(items[0].quantity, 3)
})

test('tükenen ürün sepete eklenmez', () => {
  assert.deepEqual(addCartItem([], { ...milk, stock: 0 }), [])
})

test('adet stokla sınırlıdır, bir adetten azaltınca ürün çıkar', () => {
  const original = [{ product: milk, quantity: 3 }]
  assert.equal(changeCartQuantity(original, milk.id, 1)[0].quantity, 3)
  assert.equal(changeCartQuantity(original, milk.id, -1)[0].quantity, 2)
  assert.deepEqual(
    changeCartQuantity([{ product: milk, quantity: 1 }], milk.id, -1),
    [],
  )
  assert.equal(original[0].quantity, 3)
})

test('filtre dışındaki sepet ürünü korunur, güncel fiyat ve stok uygulanır', () => {
  const other = { ...milk, id: 2, slug: 'yogurt' }
  const original = [
    { product: milk, quantity: 3 },
    { product: other, quantity: 2 },
  ]
  const next = refreshCartProducts(original, [{ ...milk, price: '59.9', stock: 1 }])
  assert.equal(next[0].quantity, 1)
  assert.equal(next[0].product.price, '59.9')
  assert.equal(next[1], original[1])
  assert.equal(original[0].quantity, 3)
  assert.deepEqual(
    refreshCartProducts([original[0]], [{ ...milk, stock: 0 }]),
    [],
  )
})

test('boş ve bozuk kayıtlar uygulamayı durdurmaz', () => {
  for (const raw of [null, '{', '{}', 'null', '42']) {
    assert.deepEqual(parseSavedCart(raw), [])
  }
})

test('kayıtlı adetler doğrulanır, tekrarlar birleşir ve fiyat verisi alınmaz', () => {
  const saved = parseSavedCart(JSON.stringify([
    { slug: 'sut', quantity: 2, price: '0.01' },
    { slug: 'sut', quantity: 1 },
    { slug: '', quantity: 1 },
    { slug: 'negatif', quantity: -1 },
    { slug: 'ondalik', quantity: 1.5 },
    { slug: 'metin', quantity: '2' },
    { slug: 'buyuk', quantity: Number.MAX_SAFE_INTEGER },
    null,
  ]))
  assert.deepEqual(saved, [{ slug: 'sut', quantity: 3 }])
})

test('kuruş hesabı ondalık yuvarlama hatası oluşturmaz', () => {
  assert.equal(priceInCents('49.9'), 4990n)
  assert.equal(priceInCents('0.1') + priceInCents('0.20'), 30n)
  assert.equal(priceInCents('12'), 1200n)
  assert.match(formatCents(30n), /0,30/u)
})

test('büyük tutarlar da kuruş kaybetmeden hesaplanır ve gösterilir', () => {
  const cents = priceInCents('99999999.99') * 2_147_483_647n
  assert.equal(cents, 21_474_836_467_852_516_353n)
  assert.match(formatCents(cents), /,53/u)
})
