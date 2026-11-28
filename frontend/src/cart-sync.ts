import {
  addCartItem,
  CART_STORAGE_KEY,
  changeCartQuantity,
  parseSavedCart,
} from './cart.ts'
import type { CartItem, CartProduct } from './cart.ts'

type CartSnapshot = {
  version: string
  items: CartItem[]
  stockAdjusted?: boolean
}

type CartChange = {
  operationId: string
  productId: number
} & ({ delta: -1 | 1 } | { remove: true })

export type CartStatus = 'loading' | 'ready' | 'error'

export type CartView = {
  userId: number
  status: CartStatus
  items: CartItem[]
  version: string | null
  pending: boolean
  storageUnavailable: boolean
  stockAdjusted: boolean
  message: string | null
}

type StorageAccess = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

type Options = {
  userId: number
  publish: (view: CartView) => void
  fetcher: typeof fetch
  legacyStorage: Pick<StorageAccess, 'getItem' | 'removeItem'>
  operationStorage: StorageAccess
  operationId: () => string
}

const SYNC_ERROR = 'Sepet eşitlenemedi. Bağlantını kontrol edip tekrar dene.'
const ACCOUNT_ERROR = 'Oturum değişti. Sepetini görmek için yeniden giriş yap.'
const CHANGE_REJECTED = 'Bu sepet değişikliği uygulanamadı. Sepet güncellendi.'
const REQUEST_TIMEOUT = 15_000
const LEGACY_ITEM_LIMIT = 100
const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u

class CartHttpError extends Error {
  readonly status: number
  readonly responseMessage: string | undefined

  constructor(status: number, message?: string) {
    super(message ?? 'Sepet isteği tamamlanamadı.')
    this.status = status
    this.responseMessage = message
  }
}

export function initialCartView(userId: number): CartView {
  return {
    userId,
    status: 'loading',
    items: [],
    version: null,
    pending: false,
    storageUnavailable: false,
    stockAdjusted: false,
    message: null,
  }
}

function restoreChanges(raw: string | null): CartChange[] {
  try {
    const value: unknown = JSON.parse(raw ?? '[]')
    if (!Array.isArray(value)) return []

    const changes = new Map<string, CartChange>()
    for (const entry of value as unknown[]) {
      if (
        typeof entry !== 'object' || entry === null ||
        !('operationId' in entry) || !('productId' in entry)
      ) continue

      const { operationId, productId } = entry
      if (
        typeof operationId !== 'string' ||
        !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(operationId) ||
        typeof productId !== 'number' || !Number.isInteger(productId) ||
        productId < 1 || productId > 2_147_483_647
      ) continue

      if ('remove' in entry && entry.remove === true && !('delta' in entry)) {
        changes.set(operationId, { operationId, productId, remove: true })
      } else if (
        !('remove' in entry) && 'delta' in entry &&
        (entry.delta === -1 || entry.delta === 1)
      ) {
        changes.set(operationId, { operationId, productId, delta: entry.delta })
      }
    }

    return [...changes.values()]
  } catch {
    return []
  }
}

function isSnapshot(value: unknown): value is CartSnapshot {
  return (
    typeof value === 'object' && value !== null &&
    'version' in value && typeof value.version === 'string' &&
    /^(0|[1-9]\d*)$/.test(value.version) &&
    'items' in value && Array.isArray(value.items)
  )
}

export function createCartSync({
  userId, publish, fetcher, legacyStorage, operationStorage, operationId,
}: Options) {
  const controller = new AbortController()
  const legacyKey = CART_STORAGE_KEY + ':user:' + userId
  const operationKey = 'sepetim:cart-operations:v1:user:' + userId
  let snapshot: CartSnapshot | null = null
  let queue: CartChange[] = []
  let running = false
  let refreshNeeded = true
  let requiredRefresh = 0
  let completedRefresh = 0
  let importChecked = false
  let legacyImportDeferred = false
  let storageUnavailable = false
  let stockAdjusted = false
  let failure: string | null = null
  let notice: string | null = null

  // Only project new clicks in this tab. A restored operation might already
  // be represented in GET /cart; its operation ID makes replay safe.
  const optimistic = new Map<string, CartProduct | undefined>()

  try {
    queue = restoreChanges(operationStorage.getItem(operationKey))
  } catch {
    storageUnavailable = true
  }

  function projectedItems() {
    let items = snapshot?.items ?? []
    for (const change of queue) {
      if (!optimistic.has(change.operationId)) continue
      if ('remove' in change) {
        items = items.filter((item) => item.product.id !== change.productId)
      } else if (items.some((item) => item.product.id === change.productId)) {
        items = changeCartQuantity(items, change.productId, change.delta)
      } else {
        const product = optimistic.get(change.operationId)
        if (change.delta === 1 && product) items = addCartItem(items, product)
      }
    }
    return items
  }

  function emit() {
    if (controller.signal.aborted) return
    publish({
      userId,
      status: snapshot ? 'ready' : failure ? 'error' : 'loading',
      items: projectedItems(),
      version: snapshot?.version ?? null,
      pending: queue.length > 0 || requiredRefresh > completedRefresh,
      storageUnavailable,
      stockAdjusted,
      message: failure ?? notice,
    })
  }

  function saveQueue() {
    try {
      if (queue.length) {
        operationStorage.setItem(operationKey, JSON.stringify(queue))
      } else {
        operationStorage.removeItem(operationKey)
      }
      storageUnavailable = false
    } catch {
      storageUnavailable = true
    }
  }

  async function request(path = '', body?: object): Promise<CartSnapshot> {
    const response = await fetcher('/api/cart' + path, {
      credentials: 'same-origin',
      cache: 'no-store',
      headers: {
        'X-Sepetim-Account-Id': String(userId),
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(REQUEST_TIMEOUT)]),
      ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}),
    })
    if (!response.ok) {
      let message: string | undefined
      if (response.status === 409) {
        try {
          const payload: unknown = await response.json()
          if (
            typeof payload === 'object' && payload !== null &&
            'message' in payload && typeof payload.message === 'string' &&
            payload.message.length <= 300
          ) message = payload.message
        } catch {
          // The generic message below also covers unreadable error responses.
        }
      }
      throw new CartHttpError(response.status, message)
    }
    const next: unknown = await response.json()
    if (!isSnapshot(next)) throw new Error('Sepet yanıtı geçerli değil.')
    return next
  }

  function accept(next: CartSnapshot) {
    if (snapshot && BigInt(next.version) < BigInt(snapshot.version)) return
    snapshot = next
    stockAdjusted ||= next.stockAdjusted === true
    failure = null
  }

  async function load() {
    if (!importChecked && !legacyImportDeferred) {
      let saved: ReturnType<typeof parseSavedCart> = []
      try {
        const parsed = parseSavedCart(legacyStorage.getItem(legacyKey))
        saved = parsed.filter(({ slug }) => SLUG_PATTERN.test(slug)).slice(0, LEGACY_ITEM_LIMIT)
        stockAdjusted ||= saved.length !== parsed.length
      } catch {
        // A disabled browser store must not make the server cart unavailable.
      }

      if (saved.length) {
        const imported = await request('/import', { items: saved })
        if (controller.signal.aborted) return
        accept(imported)
        try {
          legacyStorage.removeItem(legacyKey)
        } catch {
          // The server rejects duplicate imports even if the key survives.
        }
        importChecked = true
        return
      }
      importChecked = true
    }
    const next = await request()
    if (!controller.signal.aborted) accept(next)
  }

  function finish(change: CartChange) {
    queue.shift()
    optimistic.delete(change.operationId)
    saveQueue()
  }

  async function sync() {
    if (running || controller.signal.aborted) return
    running = true

    try {
      while (!controller.signal.aborted) {
        const change = queue[0]
        const importDue = !importChecked && !legacyImportDeferred
        if (!snapshot || importDue || (!change && refreshNeeded)) {
          refreshNeeded = false
          const observedRefresh = requiredRefresh
          await load()
          if (controller.signal.aborted) return
          completedRefresh = observedRefresh
          emit()
        } else if (change) {
          try {
            const next = await request('/changes', change)
            if (controller.signal.aborted) return
            accept(next)
            finish(change)
          } catch (error) {
            if (controller.signal.aborted) return
            if (!(error instanceof CartHttpError) || ![400, 409, 422].includes(error.status)) {
              throw error
            }
            finish(change)
            failure = null
            notice = error.responseMessage ?? CHANGE_REJECTED
            requiredRefresh += 1
            refreshNeeded = true
          }
          emit()
        } else {
          break
        }
      }
    } catch (error) {
      if (controller.signal.aborted) return
      if (error instanceof CartHttpError && [401, 403].includes(error.status)) {
        snapshot = null
        optimistic.clear()
        failure = ACCOUNT_ERROR
      } else {
        failure = SYNC_ERROR
      }
      emit()
    } finally {
      running = false
    }
  }

  function enqueue(change: CartChange, product?: CartProduct) {
    if (!snapshot || controller.signal.aborted) return
    queue.push(change)
    optimistic.set(change.operationId, product)
    notice = null
    saveQueue()
    emit()
    void sync()
  }

  return {
    userId,
    setLegacyImportDeferred(deferred: boolean) {
      if (controller.signal.aborted) return
      const resuming = legacyImportDeferred && !deferred && !importChecked
      legacyImportDeferred = deferred
      if (resuming) {
        refreshNeeded = true
        requiredRefresh += 1
        emit()
      }
      void sync()
    },
    refresh(blockCheckout = false) {
      if (controller.signal.aborted) return
      refreshNeeded = true
      if (blockCheckout) {
        requiredRefresh += 1
        emit()
      }
      void sync()
    },
    addProduct(product: CartProduct) {
      const current = projectedItems().find((item) => item.product.id === product.id)
      if ((current?.quantity ?? 0) >= (current?.product.stock ?? product.stock)) return
      enqueue({ productId: product.id, delta: 1, operationId: operationId() }, product)
    },
    changeQuantity(productId: number, delta: -1 | 1) {
      const current = projectedItems().find((item) => item.product.id === productId)
      if (!current || (delta === 1 && current.quantity >= current.product.stock)) return
      enqueue({ productId, delta, operationId: operationId() })
    },
    removeProduct(productId: number) {
      if (!projectedItems().some((item) => item.product.id === productId)) return
      enqueue({ productId, remove: true, operationId: operationId() })
    },
    close() {
      controller.abort()
    },
  }
}
