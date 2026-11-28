import { useCallback, useEffect, useRef, useState } from 'react'
import { priceInCents } from '../cart.ts'
import type { CartProduct } from '../cart.ts'
import { createCartSync, initialCartView } from '../cart-sync.ts'

export type { CartStatus } from '../cart-sync.ts'

const POLL_INTERVAL = 20_000

function useCart(userId: number, deferLegacyImport = false) {
  const [view, setView] = useState(() => initialCartView(userId))
  const syncRef = useRef<ReturnType<typeof createCartSync> | null>(null)
  const current = view.userId === userId ? view : initialCartView(userId)

  useEffect(() => {
    const sync = createCartSync({
      userId,
      publish: setView,
      fetcher: fetch,
      legacyStorage: {
        getItem: (key) => localStorage.getItem(key),
        removeItem: (key) => localStorage.removeItem(key),
      },
      operationStorage: {
        getItem: (key) => sessionStorage.getItem(key),
        setItem: (key, value) => sessionStorage.setItem(key, value),
        removeItem: (key) => sessionStorage.removeItem(key),
      },
      operationId: () => crypto.randomUUID(),
    })
    syncRef.current = sync

    function refreshWhileVisible() {
      if (document.visibilityState === 'visible') sync.refresh()
    }

    const timer = window.setInterval(refreshWhileVisible, POLL_INTERVAL)
    window.addEventListener('focus', refreshWhileVisible)
    window.addEventListener('online', refreshWhileVisible)
    document.addEventListener('visibilitychange', refreshWhileVisible)

    return () => {
      sync.close()
      if (syncRef.current === sync) syncRef.current = null
      window.clearInterval(timer)
      window.removeEventListener('focus', refreshWhileVisible)
      window.removeEventListener('online', refreshWhileVisible)
      document.removeEventListener('visibilitychange', refreshWhileVisible)
    }
  }, [userId])

  useEffect(() => {
    const sync = syncRef.current
    if (sync?.userId === userId) sync.setLegacyImportDeferred(deferLegacyImport)
  }, [deferLegacyImport, userId])

  const refresh = useCallback(() => {
    const sync = syncRef.current
    if (sync?.userId === userId) sync.refresh(true)
  }, [userId])

  const addProduct = useCallback((product: CartProduct) => {
    const sync = syncRef.current
    if (sync?.userId === userId) sync.addProduct(product)
  }, [userId])

  const changeQuantity = useCallback((productId: number, change: -1 | 1) => {
    const sync = syncRef.current
    if (sync?.userId === userId) sync.changeQuantity(productId, change)
  }, [userId])

  const removeProduct = useCallback((productId: number) => {
    const sync = syncRef.current
    if (sync?.userId === userId) sync.removeProduct(productId)
  }, [userId])

  const totalQuantity = current.items.reduce((total, item) => total + item.quantity, 0)
  const totalCents = current.items.reduce(
    (total, item) => total + priceInCents(item.product.price) * BigInt(item.quantity),
    0n,
  )

  return {
    ...current,
    totalQuantity,
    totalCents,
    addProduct,
    changeQuantity,
    removeProduct,
    refresh,
    retry: refresh,
  }
}

export default useCart
