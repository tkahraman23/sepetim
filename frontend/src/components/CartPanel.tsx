import { formatCents, priceInCents } from '../cart.ts'
import type { CartItem } from '../cart.ts'
import type { CartStatus } from '../hooks/useCart.ts'

type Props = {
  items: CartItem[]
  status: CartStatus
  totalQuantity: number
  totalCents: bigint
  storageUnavailable: boolean
  stockAdjusted: boolean
  locked?: boolean
  onChangeQuantity: (productId: number, change: -1 | 1) => void
  onRemove: (productId: number) => void
  onRetry: () => void
  onCheckout: () => void
  checkoutDisabled: boolean
  checkoutHint: string
}

function CartPanel({
  items,
  status,
  totalQuantity,
  totalCents,
  storageUnavailable,
  stockAdjusted,
  locked = false,
  onChangeQuantity,
  onRemove,
  onRetry,
  onCheckout,
  checkoutDisabled,
  checkoutHint,
}: Props) {
  return (
    <aside className="cart-panel" aria-labelledby="cart-title">
      <header className="cart-header">
        <h2 id="cart-title">Sepetin</h2>
        <span role="status">{totalQuantity} adet</span>
      </header>

      {status === 'loading' && <p role="status">Sepetin yükleniyor…</p>}

      {status === 'error' && (
        <div role="alert">
          <p>Sepetin yüklenemedi. Lütfen tekrar dene.</p>
          <button type="button" className="detail-button" onClick={onRetry}>
            Tekrar dene
          </button>
        </div>
      )}

      {status === 'ready' && (
        <>
          {stockAdjusted && (
            <p className="cart-note" role="status">
              Sepetindeki adetler ve ürünler güncel stok durumuna göre
              düzenlendi.
            </p>
          )}

          {items.length === 0 ? (
            <p className="cart-note">
              Sepetin boş. Ürün ekleyerek başlayabilirsin.
            </p>
          ) : (
            <ul className="cart-items">
              {items.map(({ product, quantity }) => (
                <li className="cart-item" key={product.id}>
                  <h3>{product.name}</h3>
                  <p className="cart-note">
                    Birim fiyat: {formatCents(priceInCents(product.price))}
                  </p>
                  <p className="cart-line-total">
                    {formatCents(
                      priceInCents(product.price) * BigInt(quantity),
                    )}
                  </p>

                  <div className="cart-item-actions">
                    <div
                      className="quantity-control"
                      role="group"
                      aria-label={`${product.name} adedi`}
                    >
                      <button
                        type="button"
                        aria-label={`${product.name} bir adet azalt`}
                        disabled={locked}
                        onClick={() => onChangeQuantity(product.id, -1)}
                      >
                        −
                      </button>
                      <span>{quantity}</span>
                      <button
                        type="button"
                        aria-label={`${product.name} bir adet artır`}
                        disabled={locked || quantity >= product.stock}
                        onClick={() => onChangeQuantity(product.id, 1)}
                      >
                        +
                      </button>
                    </div>
                    <button
                      type="button"
                      className="cart-remove"
                      aria-label={`${product.name} sepetten çıkar`}
                      disabled={locked}
                      onClick={() => onRemove(product.id)}
                    >
                      Kaldır
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}

          <p className="cart-total">
            <span>Toplam</span>
            <strong>{formatCents(totalCents)}</strong>
          </p>
          <button
            type="button"
            className="detail-button checkout-cart-cta"
            disabled={checkoutDisabled}
            aria-haspopup="dialog"
            onClick={onCheckout}
          >
            Ödemeye geç
          </button>
          <p className="cart-note checkout-cart-hint">{checkoutHint}</p>
        </>
      )}

      {storageUnavailable && (
        <p className="cart-note" role="alert">
          Sepetin kaydedilirken bir sorun oluştu. Sayfa yenilenirse son
          değişikliklerin korunamayabilir.
        </p>
      )}
    </aside>
  )
}

export default CartPanel
