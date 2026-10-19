import { useEffect, useState } from 'react'
import './App.css'
import CategoryFilter from './components/CategoryFilter.tsx'
import ProductDetailDialog from './components/ProductDetailDialog.tsx'
import ProductSearch from './components/ProductSearch.tsx'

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

const currency = new Intl.NumberFormat('tr-TR', {
  style: 'currency',
  currency: 'TRY',
})

function App() {
  const [state, setState] = useState<CatalogState>({ status: 'loading' })
  const [retryCount, setRetryCount] = useState(0)
  const [selectedCategoryId, setSelectedCategoryId] = useState<number | null>(null)
  const [selectedProductSlug, setSelectedProductSlug] = useState<string | null>(null)
  const [searchTerm, setSearchTerm] = useState('')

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
        const response = await fetch(url, {
          signal: controller.signal,
        })

        if (!response.ok) {
          throw new Error('Ürün isteği başarısız.')
        }

        const products: Product[] = await response.json()

        if (!controller.signal.aborted) {
          setState({ status: 'success', products })
        }
      } catch {
        if (!controller.signal.aborted) {
          setState({ status: 'error' })
        }
      }
    }

    void loadProducts()

    return () => controller.abort()
}, [retryCount, selectedCategoryId, searchTerm])
  return (
    <main className="catalog">
      <header className="catalog-header">
        <h1>Sepetim</h1>
        <p>Market ürünleri</p>
      </header>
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
  {searchTerm || selectedCategoryId !== null
    ? 'Seçtiğin filtrelere uygun ürün bulunamadı.'
    : 'Henüz listelenecek ürün yok.'}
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

      {state.status === 'success' && (
        state.products.length === 0 ? (
          <p className="message" role="status">
            Henüz listelenecek ürün yok.
          </p>
        ) : (
          <section className="product-grid" aria-label="Ürünler">
            {state.products.map((product) => (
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
                  {currency.format(Number(product.price))}
                </p>
                <p className={product.stock > 0 ? 'in-stock' : 'out-of-stock'}>
                  {product.stock > 0 ? 'Stokta' : 'Tükendi'}
                </p>
                <button
  type="button"
  className="detail-button"
  onClick={() => setSelectedProductSlug(product.slug)}
>
  Ürünü incele
</button>
              </article>
            ))}
          </section>
        )
      )}
      {selectedProductSlug !== null && (
  <ProductDetailDialog
    slug={selectedProductSlug}
    onClose={() => setSelectedProductSlug(null)}
  />
)}
    </main>
  )
}

export default App
