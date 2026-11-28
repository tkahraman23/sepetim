import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  catalogSlug,
  catalogPrice,
  stockQuantity,
  productMetadataChanges,
  parseStockReceiptAttempt,
  stockReceiptStorageKey,
} from '../src/admin-catalog.ts'
import type { AdminProduct } from '../src/admin-catalog.ts'

test('Turkish product and category names produce bounded ASCII slugs', () => {
  assert.equal(catalogSlug('İÇİM Tam Yağlı Süt 1 L'), 'icim-tam-yagli-sut-1-l')
  assert.equal(
    catalogSlug('  Meyve & Sebze / Çeşitleri  '),
    'meyve-sebze-cesitleri',
  )
  assert.equal(catalogSlug('çok uzun kategori adı', 10), 'cok-uzun-k')
  assert.equal(catalogSlug('🛒'), '')
})

test('catalog amounts normalize comma and leading zeros without accepting excess precision', () => {
  assert.equal(catalogPrice('00012,50'), '12.50')
  assert.equal(catalogPrice('0'), '0.00')
  assert.equal(catalogPrice('99999999.99'), '99999999.99')
  for (const value of ['-1', '1.234', '1.234,50', '100000000', '1e3', ''])
    assert.throws(() => catalogPrice(value))
})

test('stock quantities reject decimals and values outside the database integer range', () => {
  assert.equal(stockQuantity('2147483647'), 2147483647)
  assert.equal(stockQuantity('001'), 1)
  for (const value of ['0', '-1', '1.5', '1e3', '2147483648', ''])
    assert.throws(() => stockQuantity(value))
})

test('product metadata PATCH includes only changed fields and never stock, slug or image', () => {
  const product: AdminProduct = {
    id: 1,
    name: 'Süt',
    slug: 'sut',
    description: null,
    imageUrl: null,
    price: '49.9',
    purchasePrice: '30',
    stock: 12,
    isActive: true,
    category: { id: 2, name: 'Süt ürünleri', slug: 'sut-urunleri' },
  }
  const metadata = {
    name: 'Yeni süt',
    description: null,
    price: '49.90',
    purchasePrice: '30.00',
    categoryId: 2,
    isActive: true,
  }
  assert.deepEqual(productMetadataChanges(product, metadata), {
    name: 'Yeni süt',
  })
  assert.deepEqual(
    productMetadataChanges(product, { ...metadata, name: 'Süt' }),
    {},
  )
  assert.equal(product.stock, 12)
})

test('pending stock receipt preserves its exact frozen key/body and is separated per admin', () => {
  const attempt = {
    productId: 1,
    key: '12345678-1234-4234-9234-123456789abc',
    body: {
      quantity: 12,
      unitCost: '30.00',
      supplier: 'Örnek Tedarik',
      note: null,
    },
  }
  assert.deepEqual(parseStockReceiptAttempt(JSON.stringify(attempt)), attempt)
  assert.equal(parseStockReceiptAttempt(null), null)
  assert.notEqual(stockReceiptStorageKey(1), stockReceiptStorageKey(2))
})

test('pending stock receipt rejects malformed keys, edited quantities and noncanonical costs', () => {
  const attempt = {
    productId: 1,
    key: '12345678-1234-4234-9234-123456789abc',
    body: { quantity: 12, unitCost: '30.00', supplier: null, note: null },
  }
  assert.throws(() => parseStockReceiptAttempt('{'))
  assert.throws(() =>
    parseStockReceiptAttempt(JSON.stringify({ ...attempt, key: 'bad' })),
  )
  assert.throws(() =>
    parseStockReceiptAttempt(
      JSON.stringify({ ...attempt, body: { ...attempt.body, quantity: 0 } }),
    ),
  )
  assert.throws(() =>
    parseStockReceiptAttempt(
      JSON.stringify({
        ...attempt,
        body: { ...attempt.body, unitCost: '30,00' },
      }),
    ),
  )
})
