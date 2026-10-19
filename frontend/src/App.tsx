import { useCallback, useEffect, useState } from 'react'
import './App.css'
import { formatCents, priceInCents } from './cart.ts'
import AccountPanel from './components/AccountPanel.tsx'
import CartPanel from './components/CartPanel.tsx'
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

function App() {
  const [state, setState] = useState<CatalogState>({ status: 'loading' })
  const [retryCount, setRetryCount] = useState(0)
  const [selectedCategoryId, setSelectedCategoryId] = useState<number | null>(null)
  const [selectedProductSlug, setSelectedProductSlug] = useState<string | null>(null)
  const [searchTerm, setSearchTerm] = useState('')
  const cart = useCart()
  const { refreshProducts, refreshProduct, removeUnavailableProduct } = cart

  const handleProductLoaded = useCallback((product: Product) => {
    refreshProduct(product)
    setState((current) => current.status === 'success'
      ? {
        ...current,
        products: current.products.map((item) => item.id === product.id ? product : item),
      }
      : current,
    )
  }, [refreshProduct])

  const handleProductUnavailable = useCallback((slug: string) => {
    removeUnavailableProduct(slug)
    setState((current) => current.status === 'success'
      ? { ...current, products: current.products.filter((item) => item.slug !== slug) }
      : current,
    )
  }, [removeUnavailableProduct])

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
          refreshProducts(products)
          setState({ status: 'success', products })
        }
      } catch {
        if (!controller.signal.aborted) setState({ status: 'error' })
      }
    }

    void loadProducts()
    return () => controller.abort()
  }, [retryCount, selectedCategoryId, searchTerm, refreshProducts])

  return (
    <main className="catalog">
      <header className="catalog-header">
        <div>
          <h1>Sepetim</h1>
          <p>Market ürünleri</p>
        </div>
        <a className="cart-link" href="#cart-title">
          Sepetin ({cart.totalQuantity})
        </a>
      </header>

      <AccountPanel />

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
            <p className="message" role="status">Ürünler yükleniyor…</p>
          )}

          {state.status === 'error' && (
            <div className="message" role="alert">
              <p>Ürünler yüklenemedi. Lütfen tekrar dene.</p>
              <button type="button" onClick={() => setRetryCount((count) => count + 1)}>
                Tekrar dene
              </button>
            </div>
          )}

          {state.status === 'success' && (
            state.products.length === 0 ? (
              <p className="message" role="status">
                {searchTerm || selectedCategoryId !== null
                  ? 'Seçtiğin filtrelere uygun ürün bulunamadı.'
                  : 'Henüz listelenecek ürün yok.'}
              </p>
            ) : (
              <section className="product-grid" aria-label="Ürünler">
                {state.products.map((product) => {
                  const quantity = cart.items.find(
                    (item) => item.product.id === product.id,
                  )?.quantity ?? 0

                  return (
                    <article className="product-card" key={product.id}>
                      <div className="product-image">
                        {product.imageUrl ? (
                          <img src={product.imageUrl} alt={product.name} loading="lazy" />
                        ) : (
                          <span>Görsel yok</span>
                        )}
                      </div>
                      <p className="category">{product.category.name}</p>
                      <h2>{product.name}</h2>
                      <p className="price">{formatCents(priceInCents(product.price))}</p>
                      <p className={product.stock > 0 ? 'in-stock' : 'out-of-stock'}>
                        {product.stock > 0 ? 'Stokta' : 'Tükendi'}
                      </p>
                      <div className="product-actions">
                        <button
                          type="button"
                          className="detail-button"
                          disabled={cart.status !== 'ready' || quantity >= product.stock}
                          onClick={() => cart.addProduct(product)}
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
                          onClick={() => setSelectedProductSlug(product.slug)}
                        >
                          Ürünü incele
                        </button>
                      </div>
                    </article>
                  )
                })}
              </section>
            )
          )}
        </section>

        <CartPanel
          items={cart.items}
          status={cart.status}
          totalQuantity={cart.totalQuantity}
          totalCents={cart.totalCents}
          storageUnavailable={cart.storageUnavailable}
          stockAdjusted={cart.stockAdjusted}
          onChangeQuantity={cart.changeQuantity}
          onRemove={cart.removeProduct}
          onRetry={cart.retry}
        />
      </div>

      {selectedProductSlug !== null && (
        <ProductDetailDialog
          slug={selectedProductSlug}
          cartReady={cart.status === 'ready'}
          cartQuantity={cart.items.find(
            (item) => item.product.slug === selectedProductSlug,
          )?.quantity ?? 0}
          onAdd={cart.addProduct}
          onProductLoaded={handleProductLoaded}
          onProductUnavailable={handleProductUnavailable}
          onClose={() => setSelectedProductSlug(null)}
        />
      )}
    </main>
  )
}

export default App
