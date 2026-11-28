import { useCallback, useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import './App.css'
import {
  CART_STORAGE_KEY,
  formatCents,
  parseSavedCart,
  priceInCents,
} from './cart.ts'
import AccountPanel from './components/AccountPanel.tsx'
import BrandLogo from './components/BrandLogo.tsx'
import AddressPanel from './components/AddressPanel.tsx'
import AdminDashboard from './components/AdminDashboard.tsx'
import CartPanel from './components/CartPanel.tsx'
import CheckoutPanel from './components/CheckoutPanel.tsx'
import type { CheckoutControls } from './components/CheckoutPanel.tsx'
import {
  paymentReturn,
  restorePendingOrder,
  restorePendingIyzico,
} from './orders.ts'
import type { AddressSelection, Order, OrderItemInput } from './orders.ts'
import CategoryFilter from './components/CategoryFilter.tsx'
import ProductDetailDialog from './components/ProductDetailDialog.tsx'
import ProductSearch from './components/ProductSearch.tsx'
import useCart from './hooks/useCart.ts'

type Product = {
  id: number
  name: string
  slug: string
  price: string
  stock: number
  imageUrl: string | null
  category: {
    id: number
    name: string
    slug: string
  }
}

type CatalogState =
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'success'; products: Product[] }

function Catalog({
  accountControls,
  userId,
}: {
  accountControls: ReactNode
  userId: number
}) {
  const [state, setState] = useState<CatalogState>({ status: 'loading' })
  const [retryCount, setRetryCount] = useState(0)
  const [selectedCategoryId, setSelectedCategoryId] = useState<number | null>(
    null,
  )
  const [selectedProductSlug, setSelectedProductSlug] = useState<string | null>(
    null,
  )
  const [searchTerm, setSearchTerm] = useState('')
  const [delivery, setDelivery] = useState<AddressSelection>({
    status: 'loading',
    address: null,
  })
  const [restoredAttempt] = useState(() => restorePendingOrder(userId))
  const [restoredPayment] = useState(() => restorePendingIyzico(userId))
  const [paymentReturnInfo] = useState(() =>
    paymentReturn(window.location.search),
  )
  useEffect(() => {
    if (paymentReturnInfo.hasReturn) {
      window.history.replaceState(
        window.history.state,
        '',
        window.location.pathname +
          paymentReturnInfo.cleanedSearch +
          window.location.hash,
      )
    }
  }, [paymentReturnInfo])
  const [paymentDialogOpen, setPaymentDialogOpen] = useState(
    Boolean(
      restoredAttempt.attempt ||
      restoredAttempt.error ||
      restoredPayment.attempt ||
      restoredPayment.error ||
      paymentReturnInfo.orderId,
    ),
  )
  const checkoutControls = useRef<CheckoutControls | null>(null)
  const [orderLocked, setOrderLocked] = useState(
    Boolean(
      restoredAttempt.attempt ||
      restoredAttempt.error ||
      restoredPayment.attempt ||
      restoredPayment.error ||
      paymentReturnInfo.orderId,
    ),
  )
  const orderLockRef = useRef(
    Boolean(
      restoredAttempt.attempt ||
      restoredAttempt.error ||
      restoredPayment.attempt ||
      restoredPayment.error ||
      paymentReturnInfo.orderId,
    ),
  )
  const [legacyImportBlocked, setLegacyImportBlocked] = useState(
    Boolean(
      restoredAttempt.attempt &&
      restoredAttempt.attempt.body.cartVersion === undefined,
    ),
  )
  const cart = useCart(userId, legacyImportBlocked)
  const { refresh: refreshCart } = cart
  const cartReady =
    cart.status === 'ready' && !cart.pending && cart.version !== null

  const handleSelectionChange = useCallback(
    (selection: AddressSelection) => setDelivery(selection),
    [],
  )
  const handleOrderLock = useCallback((locked: boolean) => {
    orderLockRef.current = locked
    setOrderLocked(locked)
    if (locked) setSelectedProductSlug(null)
  }, [])
  const handleOrderPlaced = useCallback(
    (order: Order, _snapshot: OrderItemInput[]) => {
      if (legacyImportBlocked) {
        try {
          const key = CART_STORAGE_KEY + ':user:' + userId
          const raw = localStorage.getItem(key)
          if (raw !== null) {
            const orderedBySlug = new Map(
              order.items.map(({ slug, quantity }) => [slug, quantity]),
            )
            const remaining = parseSavedCart(raw).flatMap((item) => {
              const quantity =
                item.quantity - (orderedBySlug.get(item.slug) ?? 0)
              return quantity > 0 ? [{ ...item, quantity }] : []
            })
            localStorage.setItem(key, JSON.stringify(remaining))
          }
        } catch {
          // An unavailable browser storage area cannot be migrated.
        }
        setLegacyImportBlocked(false)
      }
      refreshCart()
      setSelectedProductSlug(null)
      setRetryCount((count) => count + 1)
    },
    [legacyImportBlocked, refreshCart, userId],
  )

  const handlePaymentResolved = useCallback(
    (_order: Order) => {
      refreshCart()
      setSelectedProductSlug(null)
      setRetryCount((count) => count + 1)
    },
    [refreshCart],
  )

  const handleProductLoaded = useCallback(
    (product: Product) => {
      refreshCart()
      setState((current) =>
        current.status === 'success'
          ? {
              ...current,
              products: current.products.map((item) =>
                item.id === product.id ? product : item,
              ),
            }
          : current,
      )
    },
    [refreshCart],
  )

  const handleProductUnavailable = useCallback(
    (slug: string) => {
      refreshCart()
      setState((current) =>
        current.status === 'success'
          ? {
              ...current,
              products: current.products.filter((item) => item.slug !== slug),
            }
          : current,
      )
    },
    [refreshCart],
  )

  useEffect(() => {
    const controller = new AbortController()

    async function loadProducts() {
      setState({ status: 'loading' })

      const params = new URLSearchParams()
      if (selectedCategoryId !== null) {
        params.set('categoryId', String(selectedCategoryId))
      }
      if (searchTerm) {
        params.set('q', searchTerm)
      }

      const query = params.toString()
      const url = query ? `/api/products?${query}` : '/api/products'

      try {
        const response = await fetch(url, { signal: controller.signal })
        if (!response.ok) throw new Error('Ürün isteği başarısız.')

        const products: Product[] = await response.json()

        if (!controller.signal.aborted) {
          setState({ status: 'success', products })
        }
      } catch {
        if (!controller.signal.aborted) setState({ status: 'error' })
      }
    }

    void loadProducts()
    return () => controller.abort()
  }, [retryCount, selectedCategoryId, searchTerm])

  return (
    <main className="catalog">
      <header className="catalog-header">
        <div>
          <h1>
            <BrandLogo />
          </h1>
          <p>Market ürünleri</p>
        </div>
        <a className="cart-link" href="#cart-title">
          Sepetin ({cart.totalQuantity})
        </a>
      </header>

      {accountControls}
      <AddressPanel
        locked={orderLocked}
        onSelectionChange={handleSelectionChange}
      />

      <div className="catalog-layout">
        <section className="catalog-products" aria-label="Ürün kataloğu">
          <ProductSearch
            onSearch={(value) => {
              setSearchTerm(value)
              setRetryCount((count) => count + 1)
            }}
          />
          <CategoryFilter
            selectedCategoryId={selectedCategoryId}
            onSelect={setSelectedCategoryId}
          />

          {state.status === 'loading' && (
            <p className="message" role="status">
              Ürünler yükleniyor…
            </p>
          )}

          {state.status === 'error' && (
            <div className="message" role="alert">
              <p>Ürünler yüklenemedi. Lütfen tekrar dene.</p>
              <button
                type="button"
                onClick={() => setRetryCount((count) => count + 1)}
              >
                Tekrar dene
              </button>
            </div>
          )}

          {state.status === 'success' &&
            (state.products.length === 0 ? (
              <p className="message" role="status">
                {searchTerm || selectedCategoryId !== null
                  ? 'Seçtiğin filtrelere uygun ürün bulunamadı.'
                  : 'Henüz listelenecek ürün yok.'}
              </p>
            ) : (
              <section className="product-grid" aria-label="Ürünler">
                {state.products.map((product) => {
                  const quantity =
                    cart.items.find((item) => item.product.id === product.id)
                      ?.quantity ?? 0

                  return (
                    <article className="product-card" key={product.id}>
                      <div className="product-image">
                        {product.imageUrl ? (
                          <img
                            src={product.imageUrl}
                            alt={product.name}
                            loading="lazy"
                          />
                        ) : (
                          <span>Görsel yok</span>
                        )}
                      </div>
                      <p className="category">{product.category.name}</p>
                      <h2>{product.name}</h2>
                      <p className="price">
                        {formatCents(priceInCents(product.price))}
                      </p>
                      <p
                        className={
                          product.stock > 0 ? 'in-stock' : 'out-of-stock'
                        }
                      >
                        {product.stock > 0 ? 'Stokta' : 'Tükendi'}
                      </p>
                      <div className="product-actions">
                        <button
                          type="button"
                          className="detail-button"
                          disabled={
                            orderLocked ||
                            cart.status !== 'ready' ||
                            quantity >= product.stock
                          }
                          onClick={() => {
                            if (!orderLockRef.current) cart.addProduct(product)
                          }}
                        >
                          {product.stock === 0
                            ? 'Tükendi'
                            : quantity >= product.stock
                              ? 'Stok sınırına ulaşıldı'
                              : 'Sepete ekle'}
                        </button>
                        <button
                          type="button"
                          className="search-clear"
                          disabled={orderLocked}
                          onClick={() => {
                            if (!orderLockRef.current)
                              setSelectedProductSlug(product.slug)
                          }}
                        >
                          Ürünü incele
                        </button>
                      </div>
                    </article>
                  )
                })}
              </section>
            ))}
        </section>

        <CartPanel
          items={cart.items}
          status={cart.status}
          totalQuantity={cart.totalQuantity}
          totalCents={cart.totalCents}
          storageUnavailable={cart.storageUnavailable}
          stockAdjusted={cart.stockAdjusted}
          syncPending={cart.pending}
          syncMessage={cart.message}
          locked={orderLocked}
          onChangeQuantity={(productId, change) => {
            if (!orderLockRef.current) cart.changeQuantity(productId, change)
          }}
          onRemove={(productId) => {
            if (!orderLockRef.current) cart.removeProduct(productId)
          }}
          onRetry={cart.retry}
          onCheckout={() => checkoutControls.current?.openFromCart()}
          checkoutDisabled={
            !orderLocked &&
            (!cartReady ||
              cart.items.length === 0 ||
              delivery.status !== 'ready' ||
              !delivery.address)
          }
          checkoutHint={
            orderLocked
              ? 'Bekleyen işleminin sonucunu ödeme ekranından kontrol et.'
              : !cartReady
                ? 'Sepet eşitlenince ödemeye geçebilirsin.'
                : cart.items.length === 0
                  ? 'Devam etmek için sepete ürün ekle.'
                  : delivery.status !== 'ready' || !delivery.address
                    ? 'Devam etmek için teslimat adresini ekle ve seç.'
                    : 'Güncel toplam sunucuda hesaplanır. iyzico sandbox test ödeme ekranına geçilir; gerçek ücret alınmaz.'
          }
        />
      </div>

      <CheckoutPanel
        userId={userId}
        initialAttempt={restoredAttempt.attempt}
        restoreError={restoredAttempt.error}
        initialPaymentAttempt={restoredPayment.attempt}
        paymentRestoreError={restoredPayment.error}
        returnOrderId={paymentReturnInfo.orderId}
        dialogOpen={paymentDialogOpen}
        onDialogOpenChange={setPaymentDialogOpen}
        controlRef={checkoutControls}
        items={cart.items}
        cartReady={cartReady}
        cartVersion={cart.version}
        selection={delivery}
        onLockChange={handleOrderLock}
        onPlaced={handleOrderPlaced}
        onRejected={() => {
          setLegacyImportBlocked(false)
          refreshCart()
          setRetryCount((count) => count + 1)
        }}
        onPaymentResolved={handlePaymentResolved}
      />

      {selectedProductSlug !== null && (
        <ProductDetailDialog
          slug={selectedProductSlug}
          cartReady={!orderLocked && cart.status === 'ready'}
          cartQuantity={
            cart.items.find((item) => item.product.slug === selectedProductSlug)
              ?.quantity ?? 0
          }
          onAdd={(product) => {
            if (!orderLockRef.current) cart.addProduct(product)
          }}
          onProductLoaded={handleProductLoaded}
          onProductUnavailable={handleProductUnavailable}
          onClose={() => setSelectedProductSlug(null)}
        />
      )}
    </main>
  )
}

function App() {
  return (
    <AccountPanel>
      {(accountControls, user) =>
        user.role === 'ADMIN' ? (
          <AdminDashboard
            key={user.id}
            adminId={user.id}
            accountControls={accountControls}
          />
        ) : (
          <Catalog
            key={user.id}
            userId={user.id}
            accountControls={accountControls}
          />
        )
      }
    </AccountPanel>
  )
}

export default App
