import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { setTimeout as wait } from 'node:timers/promises'
import { CART_STORAGE_KEY } from '../src/cart.ts'
import { createCartSync, initialCartView } from '../src/cart-sync.ts'
import type { CartView } from '../src/cart-sync.ts'

const milk = {
  id: 1,
  slug: 'sut',
  name: 'Süt',
  stock: 6,
  price: '49.90',
  imageUrl: null,
}

const userId = 12
const legacyKey = CART_STORAGE_KEY + ':user:' + userId
const operationKey = 'sepetim:cart-operations:v1:user:' + userId

function snapshot(quantity: number, version: string) {
  return Response.json({
    version,
    items: quantity > 0 ? [{ product: milk, quantity }] : [],
  })
}

function fixture(fetcher: typeof fetch, legacy = new Map<string, string>(), operations = new Map<string, string>()) {
  let current: CartView = initialCartView(userId)
  const sync = createCartSync({
    userId,
    publish: (view) => { current = view },
    fetcher,
    legacyStorage: {
      getItem: (key) => legacy.get(key) ?? null,
      removeItem: (key) => { legacy.delete(key) },
    },
    operationStorage: {
      getItem: (key) => operations.get(key) ?? null,
      setItem: (key, value) => { operations.set(key, value) },
      removeItem: (key) => { operations.delete(key) },
    },
    operationId: randomUUID,
  })

  return { sync, current: () => current }
}

async function until(condition: () => boolean) {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (condition()) return
    await wait(5)
  }
  assert.ok(condition(), 'Expected cart state was not published')
}

test('a lost response replays the same operation after reload without applying it twice', async () => {
  const operations = new Map<string, string>()
  const applied = new Set<string>()
  const received: string[] = []
  let quantity = 0
  let loseResponse = true

  const fetcher: typeof fetch = async (url, init) => {
    if (url === '/api/cart') return snapshot(quantity, String(applied.size))
    assert.equal(url, '/api/cart/changes')
    assert.equal(new Headers(init?.headers).get('X-Sepetim-Account-Id'), String(userId))
    const change = JSON.parse(String(init?.body)) as { operationId: string; delta: number }
    received.push(change.operationId)
    if (!applied.has(change.operationId)) {
      applied.add(change.operationId)
      quantity += change.delta
    }
    if (loseResponse) {
      loseResponse = false
      throw new TypeError('response lost')
    }
    return snapshot(quantity, String(applied.size))
  }

  const first = fixture(fetcher, undefined, operations)
  try {
    first.sync.refresh()
    await until(() => first.current().status === 'ready')
    first.sync.addProduct(milk)
    assert.equal(first.current().items[0].quantity, 1)
    assert.equal(first.current().pending, true)
    await until(() => first.current().message !== null)
    assert.ok(operations.has(operationKey))
  } finally {
    first.sync.close()
  }

  const second = fixture(fetcher, undefined, operations)
  try {
    second.sync.refresh()
    await until(() => second.current().status === 'ready' && !second.current().pending)
    assert.equal(second.current().items[0].quantity, 1)
    assert.equal(received.length, 2)
    assert.equal(received[0], received[1])
    assert.equal(operations.has(operationKey), false)
  } finally {
    second.sync.close()
  }
})

test('rapid cart changes are serialized and refresh adopts the new server cart after checkout', async () => {
  const received: Array<{ delta?: number; remove?: boolean }> = []
  let quantity = 0
  let version = 0
  let releaseFirst!: () => void
  const firstResponse = new Promise<void>((resolve) => { releaseFirst = resolve })

  const fetcher: typeof fetch = async (url, init) => {
    if (url === '/api/cart') return snapshot(quantity, String(version))
    assert.equal(url, '/api/cart/changes')
    const change = JSON.parse(String(init?.body)) as { delta?: number; remove?: boolean }
    received.push(change)
    if (received.length === 1) await firstResponse
    quantity = change.remove ? 0 : Math.max(0, quantity + (change.delta ?? 0))
    version += 1
    return snapshot(quantity, String(version))
  }

  const { sync, current } = fixture(fetcher)
  try {
    sync.refresh()
    await until(() => current().status === 'ready')
    sync.addProduct(milk)
    sync.addProduct(milk)
    sync.changeQuantity(milk.id, 1)
    sync.removeProduct(milk.id)
    sync.addProduct(milk)
    assert.equal(current().items[0].quantity, 1)
    assert.equal(current().pending, true)
    assert.equal(received.length, 1)

    releaseFirst()
    await until(() => !current().pending)
    assert.deepEqual(received.map((change) => change.remove ?? change.delta), [1, 1, 1, true, 1])
    assert.equal(current().items[0].quantity, 1)

    quantity = 0
    version += 1
    sync.refresh(true)
    assert.equal(current().pending, true)
    await until(() => current().version === String(version) && !current().pending)
    assert.deepEqual(current().items, [])
    assert.equal(received.length, 5)
  } finally {
    releaseFirst()
    sync.close()
  }
})

test('imports only matching legacy account data and keeps it until confirmed', async () => {
  const legacy = new Map([
    [legacyKey, JSON.stringify([{ slug: 'sut', quantity: 2 }])],
    [CART_STORAGE_KEY, JSON.stringify([{ slug: 'guest', quantity: 1 }])],
    [CART_STORAGE_KEY + ':user:13', JSON.stringify([{ slug: 'other', quantity: 3 }])],
  ])
  let requests = 0
  const fetcher: typeof fetch = async (url, init) => {
    requests += 1
    assert.equal(url, '/api/cart/import')
    assert.equal(new Headers(init?.headers).get('X-Sepetim-Account-Id'), String(userId))
    assert.deepEqual(JSON.parse(String(init?.body)), { items: [{ slug: 'sut', quantity: 2 }] })
    if (requests === 1) throw new TypeError('network disconnected')
    return snapshot(2, '1')
  }

  const { sync, current } = fixture(fetcher, legacy)
  try {
    sync.refresh()
    await until(() => current().status === 'error')
    assert.equal(legacy.has(legacyKey), true)
    sync.refresh()
    await until(() => current().status === 'ready')
    assert.equal(current().items[0].quantity, 2)
    assert.equal(legacy.has(legacyKey), false)
    assert.equal(legacy.size, 2)
  } finally {
    sync.close()
  }
})

test('waits for a pending legacy order before importing without losing queued cart changes', async () => {
  const legacy = new Map([
    [legacyKey, JSON.stringify([{ slug: 'sut', quantity: 3 }])],
  ])
  const operations = new Map<string, string>()
  const requests: string[] = []
  let releaseChange!: () => void
  const changeResponse = new Promise<void>((resolve) => { releaseChange = resolve })
  const fetcher: typeof fetch = async (url, init) => {
    requests.push(String(url))
    if (url === '/api/cart') return snapshot(0, '0')
    if (url === '/api/cart/changes') {
      await changeResponse
      return snapshot(1, '1')
    }
    assert.equal(url, '/api/cart/import')
    assert.deepEqual(JSON.parse(String(init?.body)), { items: [{ slug: 'sut', quantity: 2 }] })
    return snapshot(2, '2')
  }

  const { sync, current } = fixture(fetcher, legacy, operations)
  try {
    sync.setLegacyImportDeferred(true)
    await until(() => current().status === 'ready')
    sync.refresh(true)
    await until(() => !current().pending)
    assert.deepEqual(requests, ['/api/cart', '/api/cart'])
    assert.equal(legacy.has(legacyKey), true)

    sync.addProduct(milk)
    assert.ok(operations.has(operationKey))
    legacy.set(legacyKey, JSON.stringify([{ slug: 'sut', quantity: 2 }]))
    sync.setLegacyImportDeferred(false)
    assert.equal(current().pending, true)
    assert.deepEqual(requests, ['/api/cart', '/api/cart', '/api/cart/changes'])

    releaseChange()
    await until(() => !current().pending)
    assert.deepEqual(requests, [
      '/api/cart',
      '/api/cart',
      '/api/cart/changes',
      '/api/cart/import',
    ])
    assert.equal(current().items[0].quantity, 2)
    assert.equal(operations.has(operationKey), false)
    assert.equal(legacy.has(legacyKey), false)
  } finally {
    releaseChange()
    sync.close()
  }
})

test('a switched cookie clears the old cart and keeps retry scoped to its original account', async () => {
  let mismatched = false
  const seen: Array<string | null> = []
  const fetcher: typeof fetch = async (_url, init) => {
    seen.push(new Headers(init?.headers).get('X-Sepetim-Account-Id'))
    return mismatched ? new Response(null, { status: 403 }) : snapshot(1, '0')
  }

  const { sync, current } = fixture(fetcher)
  try {
    sync.refresh()
    await until(() => current().status === 'ready')
    assert.equal(current().items[0].quantity, 1)
    mismatched = true
    sync.refresh()
    await until(() => current().status === 'error')
    assert.deepEqual(current().items, [])
    assert.equal(current().version, null)
    sync.addProduct(milk)
    assert.deepEqual(seen, [String(userId), String(userId)])
  } finally {
    sync.close()
  }
})
