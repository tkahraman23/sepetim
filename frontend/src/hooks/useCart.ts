import { useCallback, useEffect, useRef, useState } from 'react'
import {
  addCartItem,
  CART_STORAGE_KEY,
  changeCartQuantity,
  parseSavedCart,
  priceInCents,
  refreshCartProducts,
} from '../cart.ts'
import type { CartItem, CartProduct } from '../cart.ts'
import { consumeOrderedItems } from '../orders.ts'
import type { OrderItemInput } from '../orders.ts'

export type CartStatus = 'loading' | 'ready' | 'error'

function useCart(userId: number) {
  const storageKey = `${CART_STORAGE_KEY}:user:${userId}`
  const [items, setItems] = useState<CartItem[]>([])
  const [status, setStatus] = useState<CartStatus>('loading')
  const [retryCount, setRetryCount] = useState(0)
  const [storageUnavailable, setStorageUnavailable] = useState(false)
  const [stockAdjusted, setStockAdjusted] = useState(false)
  const itemsRef = useRef<CartItem[]>([])

  // Art arda gelen işlemler React renderını beklemeden aynı sepeti günceller.
  const updateItems = useCallback(
    (update: (current: CartItem[]) => CartItem[]) => {
      const next = update(itemsRef.current)
      if (next === itemsRef.current) return

      itemsRef.current = next
      setItems(next)

      try {
        const saved = next.map(({ product, quantity }) => ({
          slug: product.slug,
          quantity,
        }))
        localStorage.setItem(storageKey, JSON.stringify(saved))
        setStorageUnavailable(false)
      } catch {
        setStorageUnavailable(true)
      }
    },
    [storageKey],
  )

  useEffect(() => {
    const controller = new AbortController()

    async function restoreCart() {
      setStatus('loading')

      let raw: string | null = null
      try {
        raw = localStorage.getItem(storageKey)
      } catch {
        setStorageUnavailable(true)
      }

      const savedItems = parseSavedCart(raw)

      try {
        const restored = await Promise.all(
          savedItems.map(async (saved) => {
            const response = await fetch(
              `/api/products/${encodeURIComponent(saved.slug)}`,
              { signal: controller.signal },
            )

            if (response.status === 404) return null
            if (!response.ok) throw new Error('Sepet yüklenemedi.')

            const product: CartProduct = await response.json()
            const quantity = Math.min(saved.quantity, product.stock)
            return quantity > 0 ? { product, quantity } : null
          }),
        )

        if (controller.signal.aborted) return

        const nextItems = restored.filter((item) => item !== null)
        setStockAdjusted(
          nextItems.length !== savedItems.length ||
            restored.some(
              (item, index) =>
                item !== null && item.quantity !== savedItems[index].quantity,
            ),
        )
        updateItems(() => nextItems)
        setStatus('ready')
      } catch {
        if (!controller.signal.aborted) setStatus('error')
      }
    }

    void restoreCart()
    return () => controller.abort()
  }, [retryCount, storageKey, updateItems])

  const addProduct = useCallback(
    (product: CartProduct) => {
      if (status !== 'ready') return
      updateItems((current) => addCartItem(current, product))
    },
    [status, updateItems],
  )

  const changeQuantity = useCallback(
    (productId: number, change: -1 | 1) => {
      if (status !== 'ready') return
      updateItems((current) => changeCartQuantity(current, productId, change))
    },
    [status, updateItems],
  )

  const removeProduct = useCallback(
    (productId: number) => {
      updateItems((current) =>
        current.some((item) => item.product.id === productId)
          ? current.filter((item) => item.product.id !== productId)
          : current,
      )
    },
    [updateItems],
  )

  const removeUnavailableProduct = useCallback(
    (slug: string) => {
      updateItems((current) =>
        current.some((item) => item.product.slug === slug)
          ? current.filter((item) => item.product.slug !== slug)
          : current,
      )
    },
    [updateItems],
  )

  const refreshProducts = useCallback(
    (products: CartProduct[]) => {
      updateItems((current) => refreshCartProducts(current, products))
    },
    [updateItems],
  )

  const refreshProduct = useCallback(
    (product: CartProduct) => {
      refreshProducts([product])
    },
    [refreshProducts],
  )

  const consumeOrder = useCallback(
    (ordered: OrderItemInput[]) => {
      updateItems((current) => consumeOrderedItems(current, ordered))
    },
    [updateItems],
  )

  const totalQuantity = items.reduce((total, item) => total + item.quantity, 0)
  const totalCents = items.reduce(
    (total, item) =>
      total + priceInCents(item.product.price) * BigInt(item.quantity),
    0n,
  )

  return {
    items,
    status,
    storageUnavailable,
    stockAdjusted,
    totalQuantity,
    totalCents,
    addProduct,
    changeQuantity,
    removeProduct,
    removeUnavailableProduct,
    refreshProducts,
    refreshProduct,
    consumeOrder,
    retry: () => setRetryCount((count) => count + 1),
  }
}

export default useCart
