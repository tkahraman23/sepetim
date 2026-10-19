import { useEffect, useRef, useState } from 'react'
import { formatCents, priceInCents } from '../cart.ts'
import type { CartProduct } from '../cart.ts'

type ProductDetail = {
  id: number
  name: string
  slug: string
  description: string | null
  price: string
  stock: number
  imageUrl: string | null
  category: {
    id: number
    name: string
    slug: string
  }
}

type Props = {
  slug: string
  onClose: () => void
  cartReady: boolean
  cartQuantity: number
  onAdd: (product: CartProduct) => void
  onProductLoaded: (product: ProductDetail) => void
  onProductUnavailable: (slug: string) => void
}

type DetailState =
  | { status: 'loading' }
  | { status: 'not-found' }
  | { status: 'error' }
  | { status: 'success'; product: ProductDetail }

function ProductDetailDialog({
  slug,
  onClose,
  cartReady,
  cartQuantity,
  onAdd,
  onProductLoaded,
  onProductUnavailable,
}: Props) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const [state, setState] = useState<DetailState>({ status: 'loading' })
  const [retryCount, setRetryCount] = useState(0)

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return

    dialog.showModal()

    return () => dialog.close()
  }, [])

  useEffect(() => {
    const controller = new AbortController()

    async function loadProduct() {
      setState({ status: 'loading' })

      try {
        const response = await fetch(
          `/api/products/${encodeURIComponent(slug)}`,
          { signal: controller.signal },
        )

        if (controller.signal.aborted) return

        if (response.status === 404) {
          onProductUnavailable(slug)
          setState({ status: 'not-found' })
          return
        }

        if (!response.ok) {
          throw new Error('Ürün detayı alınamadı.')
        }

        const product: ProductDetail = await response.json()

        if (!controller.signal.aborted) {
          onProductLoaded(product)
          setState({ status: 'success', product })
        }
      } catch {
        if (!controller.signal.aborted) {
          setState({ status: 'error' })
        }
      }
    }

    void loadProduct()

    return () => controller.abort()
  }, [slug, retryCount, onProductLoaded, onProductUnavailable])

  function closeDialog() {
    dialogRef.current?.close()
    onClose()
  }

  return (
    <dialog
      ref={dialogRef}
      className="product-dialog"
      aria-labelledby="product-detail-title"
      onCancel={(event) => {
        event.preventDefault()
        closeDialog()
      }}
    >
      <header className="detail-header">
        <h2 id="product-detail-title">
          {state.status === 'success' ? state.product.name : 'Ürün detayı'}
        </h2>
        <button
          type="button"
          className="detail-button"
          onClick={closeDialog}
        >
          Kapat
        </button>
      </header>

      {state.status === 'loading' && (
        <p role="status">Ürün detayı yükleniyor…</p>
      )}

      {state.status === 'not-found' && (
        <p role="status">Ürün bulunamadı.</p>
      )}

      {state.status === 'error' && (
        <div className="message" role="alert">
          <p>Ürün detayı yüklenemedi.</p>
          <button
            type="button"
            onClick={() => setRetryCount((count) => count + 1)}
          >
            Tekrar dene
          </button>
        </div>
      )}

      {state.status === 'success' && (
        <div>
          <div className="product-image">
            {state.product.imageUrl ? (
              <img src={state.product.imageUrl} alt={state.product.name} />
            ) : (
              <span>Görsel yok</span>
            )}
          </div>
          <p className="category">{state.product.category.name}</p>
          <p className="product-description">
            {state.product.description ??
              'Bu ürün için henüz açıklama bulunmuyor.'}
          </p>
          <p className="price">
            {formatCents(priceInCents(state.product.price))}
          </p>
          <p className={state.product.stock > 0 ? 'in-stock' : 'out-of-stock'}>
            {state.product.stock > 0 ? 'Stokta' : 'Tükendi'}
          </p>
          <button
            type="button"
            className="detail-button"
            disabled={!cartReady || cartQuantity >= state.product.stock}
            onClick={() => onAdd(state.product)}
          >
            {state.product.stock === 0
              ? 'Tükendi'
              : cartQuantity >= state.product.stock
                ? 'Stok sınırına ulaşıldı'
                : 'Sepete ekle'}
          </button>
          {cartQuantity > 0 && (
            <p role="status">Sepetinde {cartQuantity} adet var.</p>
          )}
        </div>
      )}
    </dialog>
  )
}

export default ProductDetailDialog