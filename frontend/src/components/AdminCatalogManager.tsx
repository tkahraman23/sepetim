import { useCallback, useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { adminCents, adminMoney } from '../admin-money.ts'
import {
  catalogPrice,
  catalogSlug,
  productMetadataChanges,
  restoreStockReceipt,
  stockQuantity,
  stockReceiptStorageKey,
} from '../admin-catalog.ts'
import type {
  AdminCategory,
  AdminProduct,
  ProductCreateInput,
  ProductMetadata,
  StockReceipt,
  StockReceiptAttempt,
  StockReceiptBody,
} from '../admin-catalog.ts'
import './AdminCatalogManager.css'

type ListState<T> = {
  url: string
  status: 'loading' | 'ready' | 'error'
  data: T[]
}
type Editor =
  | { kind: 'product'; product: AdminProduct | null }
  | { kind: 'category'; category: AdminCategory | null }
  | { kind: 'stock'; productId: number; product?: AdminProduct }
  | { kind: 'image'; product: AdminProduct }

async function apiError(response: Response): Promise<string> {
  if (response.status >= 500)
    return 'Sunucu işlemi tamamlayamadı. Lütfen tekrar dene.'
  try {
    const body: unknown = await response.json()
    if (typeof body === 'object' && body !== null && 'message' in body) {
      if (typeof body.message === 'string') return body.message
      if (
        Array.isArray(body.message) &&
        body.message.every((item) => typeof item === 'string')
      )
        return body.message.join(' ')
    }
  } catch {
    /* Genel hata metni gösterilir. */
  }
  return 'İşlem tamamlanamadı. Bilgileri kontrol edip tekrar dene.'
}
function money(value: string) {
  return adminMoney(adminCents(value))
}
function receiptDate(value: string) {
  return new Intl.DateTimeFormat('tr-TR', {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date(value))
}

function useAdminList<T>(url: string, onDenied: () => void) {
  const [state, setState] = useState<ListState<T>>({
    url,
    status: 'loading',
    data: [],
  })
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    void fetch(url, {
      credentials: 'same-origin',
      cache: 'no-store',
      signal: controller.signal,
    })
      .then(async (response) => {
        if (controller.signal.aborted) return
        if (response.status === 401 || response.status === 403) {
          onDenied()
          return
        }
        if (!response.ok) throw new Error('Liste yüklenemedi.')
        const data: T[] = await response.json()
        if (!controller.signal.aborted) setState({ url, status: 'ready', data })
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setState((current) => ({
            url,
            status: 'error',
            data: current.url === url ? current.data : [],
          }))
      })
    return () => controller.abort()
  }, [url, retry, onDenied])
  return {
    status: state.url === url ? state.status : 'loading',
    data: state.url === url ? state.data : [],
    refresh() {
      setState((current) => ({
        url,
        status: 'loading',
        data: current.url === url ? current.data : [],
      }))
      setRetry((value) => value + 1)
    },
  }
}
function ListMessage({ status, retry }: { status: string; retry: () => void }) {
  if (status === 'loading')
    return (
      <p className="ac-note" role="status">
        Güncel veriler yükleniyor…
      </p>
    )
  if (status !== 'error') return null
  return (
    <div className="ac-list-error" role="alert">
      <p>Liste yenilenemedi. Görünen kayıtlar güncel olmayabilir.</p>
      <button type="button" className="search-clear" onClick={retry}>
        Yeniden yükle
      </button>
    </div>
  )
}

function ProductForm({
  product,
  categories,
  busy,
  error,
  onSave,
  onProblem,
}: {
  product: AdminProduct | null
  categories: AdminCategory[]
  busy: boolean
  error: string
  onSave: (value: ProductCreateInput | ProductMetadata) => void
  onProblem: (message: string) => void
}) {
  const [name, setName] = useState(product?.name ?? '')
  const [slug, setSlug] = useState(product?.slug ?? '')
  const [customSlug, setCustomSlug] = useState(false)
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    const data = new FormData(event.currentTarget)
    const read = (key: string) => String(data.get(key) ?? '').trim()
    try {
      const metadata: ProductMetadata = {
        name: name.trim(),
        description: read('description') || null,
        price: catalogPrice(read('price')),
        purchasePrice: read('purchasePrice')
          ? catalogPrice(read('purchasePrice'))
          : null,
        categoryId: Number(read('categoryId')),
        isActive: data.get('isActive') === 'on',
      }
      onSave(product ? metadata : { ...metadata, slug: slug.trim() })
    } catch (failure) {
      onProblem(
        failure instanceof Error
          ? failure.message
          : 'Ürün bilgilerini kontrol et.',
      )
    }
  }
  return (
    <form
      className="ac-form"
      aria-label={product ? 'Ürünü düzenle' : 'Yeni ürün ekle'}
      onSubmit={submit}
    >
      <fieldset disabled={busy}>
        <div className="ac-form-grid">
          <label>
            Ürün adı
            <input
              required
              minLength={2}
              maxLength={150}
              value={name}
              onChange={(event) => {
                setName(event.target.value)
                if (!product && !customSlug)
                  setSlug(catalogSlug(event.target.value))
              }}
            />
          </label>
          <label>
            Ürün bağlantı adı (slug)
            <input
              required
              maxLength={180}
              pattern="[a-z0-9]+(-[a-z0-9]+)*"
              value={slug}
              readOnly={Boolean(product)}
              onChange={(event) => {
                setCustomSlug(true)
                setSlug(event.target.value)
              }}
            />
            <small>
              {product
                ? 'Ürünün bağlantı adı sonradan değiştirilmez.'
                : 'Küçük İngilizce harf, rakam ve tire kullanılır.'}
            </small>
          </label>
          <label>
            Kategori
            <select
              name="categoryId"
              required
              defaultValue={product?.category.id ?? ''}
            >
              <option value="" disabled>
                Kategori seç
              </option>
              {categories.map((category) => (
                <option key={category.id} value={category.id}>
                  {category.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Satış fiyatı (₺)
            <input
              name="price"
              inputMode="decimal"
              maxLength={11}
              required
              placeholder="49,90"
              defaultValue={product?.price ?? ''}
            />
          </label>
          <label>
            Alış fiyatı (₺, isteğe bağlı)
            <input
              name="purchasePrice"
              inputMode="decimal"
              maxLength={11}
              placeholder="Belirtilmedi"
              defaultValue={product?.purchasePrice ?? ''}
            />
            <small>
              Stok girişi kaydedildiğinde girişteki birim maliyetle güncellenir.
            </small>
          </label>
          <label className="ac-check">
            <input
              name="isActive"
              type="checkbox"
              defaultChecked={product?.isActive ?? true}
            />{' '}
            Katalogda aktif
          </label>
          <label className="ac-form-wide">
            Açıklama
            <textarea
              name="description"
              rows={4}
              maxLength={4000}
              defaultValue={product?.description ?? ''}
            />
          </label>
        </div>
        {!product && (
          <p className="ac-note">
            Yeni ürün sıfır stokla açılır. Kaydettikten sonra stok girişi
            yapabilirsin.
          </p>
        )}
        {error && (
          <p className="account-error" role="alert">
            {error}
          </p>
        )}
        <button type="submit" className="detail-button">
          {busy
            ? 'Kaydediliyor…'
            : product
              ? 'Değişiklikleri kaydet'
              : 'Ürünü oluştur'}
        </button>
      </fieldset>
    </form>
  )
}
function CategoryForm({
  category,
  busy,
  error,
  onSave,
}: {
  category: AdminCategory | null
  busy: boolean
  error: string
  onSave: (value: { name: string; slug?: string }) => void
}) {
  const [name, setName] = useState(category?.name ?? '')
  const [slug, setSlug] = useState(category?.slug ?? '')
  const [customSlug, setCustomSlug] = useState(false)
  return (
    <form
      className="ac-form"
      aria-label={category ? 'Kategoriyi düzenle' : 'Yeni kategori ekle'}
      onSubmit={(event) => {
        event.preventDefault()
        if (!busy)
          onSave(
            category
              ? { name: name.trim() }
              : { name: name.trim(), slug: slug.trim() },
          )
      }}
    >
      <fieldset disabled={busy}>
        <div className="ac-form-grid">
          <label>
            Kategori adı
            <input
              required
              minLength={2}
              maxLength={100}
              value={name}
              onChange={(event) => {
                setName(event.target.value)
                if (!category && !customSlug)
                  setSlug(catalogSlug(event.target.value, 120))
              }}
            />
          </label>
          <label>
            Kategori bağlantı adı (slug)
            <input
              required
              maxLength={120}
              pattern="[a-z0-9]+(-[a-z0-9]+)*"
              readOnly={Boolean(category)}
              value={slug}
              onChange={(event) => {
                setCustomSlug(true)
                setSlug(event.target.value)
              }}
            />
            <small>
              {category
                ? 'Bağlantı adı sonradan değiştirilmez.'
                : 'Kategori adına göre otomatik hazırlanır; değiştirebilirsin.'}
            </small>
          </label>
        </div>
        {error && (
          <p className="account-error" role="alert">
            {error}
          </p>
        )}
        <button type="submit" className="detail-button">
          {busy
            ? 'Kaydediliyor…'
            : category
              ? 'Kategoriyi güncelle'
              : 'Kategori oluştur'}
        </button>
      </fieldset>
    </form>
  )
}
function StockForm({
  productId,
  product,
  products,
  initialBody,
  locked,
  busy,
  error,
  onProductChange,
  onSave,
  onProblem,
}: {
  productId: number
  product: AdminProduct | undefined
  products: AdminProduct[]
  initialBody?: StockReceiptBody
  locked: boolean
  busy: boolean
  error: string
  onProductChange: (id: number) => void
  onSave: (productId: number, body: StockReceiptBody) => void
  onProblem: (message: string) => void
}) {
  const choices = products.some((item) => item.id === productId)
    ? products
    : [...products, product ?? { id: productId, name: `Ürün #${productId}` }]
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (locked || busy) return
    const data = new FormData(event.currentTarget)
    const read = (key: string) => String(data.get(key) ?? '').trim()
    try {
      onSave(productId, {
        quantity: stockQuantity(read('quantity')),
        unitCost: catalogPrice(read('unitCost')),
        supplier: read('supplier') || null,
        note: read('note') || null,
      })
    } catch (failure) {
      onProblem(
        failure instanceof Error
          ? failure.message
          : 'Stok girişini kontrol et.',
      )
    }
  }
  return (
    <form className="ac-form" aria-label="Gerçek stok girişi" onSubmit={submit}>
      <fieldset disabled={locked || busy}>
        <div className="ac-form-grid">
          <label>
            Ürün
            <select
              value={productId}
              onChange={(event) => onProductChange(Number(event.target.value))}
            >
              {choices.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Gelen adet
            <input
              name="quantity"
              required
              inputMode="numeric"
              pattern="[0-9]+"
              maxLength={10}
              defaultValue={initialBody?.quantity ?? 1}
            />
          </label>
          <label>
            Birim alış maliyeti (₺)
            <input
              name="unitCost"
              required
              inputMode="decimal"
              maxLength={11}
              placeholder="30,00"
              defaultValue={
                initialBody?.unitCost ?? product?.purchasePrice ?? ''
              }
            />
          </label>
          <label>
            Tedarikçi (isteğe bağlı)
            <input
              name="supplier"
              maxLength={150}
              defaultValue={initialBody?.supplier ?? ''}
            />
          </label>
          <label className="ac-form-wide">
            Not (isteğe bağlı)
            <textarea
              name="note"
              rows={3}
              maxLength={500}
              defaultValue={initialBody?.note ?? ''}
            />
          </label>
        </div>
        <p className="ac-note">
          Bu işlem gerçek stok adedini artırır ve ürünün alış fiyatını girilen
          birim maliyetle günceller.
        </p>
        {error && (
          <p className="account-error" role="alert">
            {error}
          </p>
        )}
        <button type="submit" className="detail-button">
          {busy ? 'Stok girişi kaydediliyor…' : 'Stok girişini kaydet'}
        </button>
      </fieldset>
    </form>
  )
}
function ImageForm({
  product,
  busy,
  error,
  onUpload,
  onRemove,
  onProblem,
}: {
  product: AdminProduct
  busy: boolean
  error: string
  onUpload: (file: File) => void
  onRemove: () => void
  onProblem: (message: string) => void
}) {
  const [file, setFile] = useState<File | null>(null)
  return (
    <form
      className="ac-form ac-image-form"
      aria-label="Ürün görselini yönet"
      onSubmit={(event) => {
        event.preventDefault()
        if (file && !busy) onUpload(file)
      }}
    >
      <div className="ac-image-preview">
        {product.imageUrl ? (
          <img src={product.imageUrl} alt={product.name} />
        ) : (
          <span>Henüz görsel yok</span>
        )}
      </div>
      <fieldset disabled={busy}>
        <label>
          Yeni ürün görseli
          <input
            type="file"
            accept="image/jpeg,image/png,image/webp"
            onChange={(event) => {
              const next = event.target.files?.[0] ?? null
              if (!next) {
                setFile(null)
                return
              }
              if (
                !['image/jpeg', 'image/png', 'image/webp'].includes(
                  next.type,
                ) ||
                next.size > 5 * 1024 * 1024
              ) {
                setFile(null)
                onProblem(
                  'En fazla 5 MB boyutunda JPG, PNG veya WebP görseli seç.',
                )
                return
              }
              setFile(next)
              onProblem('')
            }}
          />
          <small>JPG, PNG veya WebP · En fazla 5 MB</small>
        </label>
        {file && <p className="ac-note">Seçilen dosya: {file.name}</p>}
        {error && (
          <p className="account-error" role="alert">
            {error}
          </p>
        )}
        <div className="ac-actions">
          <button type="submit" className="detail-button" disabled={!file}>
            {busy ? 'İşlem yapılıyor…' : 'Görseli yükle'}
          </button>
          <button
            type="button"
            className="search-clear"
            disabled={!product.imageUrl}
            onClick={onRemove}
          >
            Mevcut görseli kaldır
          </button>
        </div>
      </fieldset>
    </form>
  )
}

function CatalogWorkspace({
  adminId,
  onDenied,
}: {
  adminId: number
  onDenied: () => void
}) {
  const products = useAdminList<AdminProduct>('/api/admin/products', onDenied)
  const categories = useAdminList<AdminCategory>(
    '/api/admin/categories',
    onDenied,
  )
  const [receiptFilter, setReceiptFilter] = useState('')
  const receipts = useAdminList<StockReceipt>(
    receiptFilter
      ? `/api/admin/stock-receipts?productId=${receiptFilter}`
      : '/api/admin/stock-receipts',
    onDenied,
  )
  const [restored] = useState(() => restoreStockReceipt(adminId))
  const [pending, setPending] = useState<StockReceiptAttempt | null>(
    restored.attempt,
  )
  const [receiptPhase, setReceiptPhase] = useState<
    'idle' | 'submitting' | 'uncertain' | 'blocked'
  >(restored.error ? 'blocked' : restored.attempt ? 'uncertain' : 'idle')
  const [receiptError, setReceiptError] = useState(restored.error)
  const [confirmedReceipt, setConfirmedReceipt] = useState<StockReceipt | null>(
    null,
  )
  const [mode, setMode] = useState<Editor | null>(
    restored.attempt
      ? { kind: 'stock', productId: restored.attempt.productId }
      : null,
  )
  const [busy, setBusy] = useState(false)
  const [formError, setFormError] = useState('')
  const [notice, setNotice] = useState('')
  const [search, setSearch] = useState('')
  const [categoryFilter, setCategoryFilter] = useState('')
  const [activeFilter, setActiveFilter] = useState('all')
  const [deleteCategory, setDeleteCategory] = useState<AdminCategory | null>(
    null,
  )
  const pendingRef = useRef<StockReceiptAttempt | null>(restored.attempt)
  const requestRef = useRef<AbortController | null>(null)
  useEffect(() => () => requestRef.current?.abort('unmount'), [])

  function openEditor(next: Editor) {
    if (requestRef.current) return
    if (
      next.kind === 'stock' &&
      (pendingRef.current || receiptPhase === 'blocked')
    ) {
      const attempt = pendingRef.current
      if (attempt) setMode({ kind: 'stock', productId: attempt.productId })
      return
    }
    setMode(next)
    setFormError('')
    setNotice('')
    setDeleteCategory(null)
  }
  function refreshCatalog() {
    products.refresh()
    categories.refresh()
  }

  async function mutate<T>(
    path: string,
    method: string,
    body: object | FormData | undefined,
    success: (data: T) => void,
  ) {
    if (requestRef.current) return
    const controller = new AbortController()
    requestRef.current = controller
    setBusy(true)
    setFormError('')
    setNotice('')
    try {
      const response = await fetch(path, {
        method,
        credentials: 'same-origin',
        signal: controller.signal,
        ...(body instanceof FormData
          ? { body }
          : body
            ? {
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(body),
              }
            : {}),
      })
      if (controller.signal.aborted) return
      if (response.status === 401 || response.status === 403) {
        onDenied()
        return
      }
      if (!response.ok) {
        const message = await apiError(response)
        if (!controller.signal.aborted) {
          setFormError(message)
          if (response.status === 409) refreshCatalog()
        }
        return
      }
      const data =
        response.status === 204
          ? (undefined as T)
          : ((await response.json()) as T)
      if (!controller.signal.aborted) success(data)
    } catch {
      if (!controller.signal.aborted)
        setFormError(
          'Sunucudan yanıt alınamadı. Tekrar kaydetmeden önce listeyi yenileyip işlemin sonucunu kontrol et.',
        )
    } finally {
      if (!controller.signal.aborted) {
        requestRef.current = null
        setBusy(false)
      }
    }
  }

  function saveProduct(value: ProductCreateInput | ProductMetadata) {
    if (mode?.kind !== 'product') return
    const product = mode.product
    if (product) {
      const patch = productMetadataChanges(product, value)
      if (Object.keys(patch).length === 0) {
        setNotice('Ürün bilgilerinde değişiklik yok.')
        setMode(null)
        return
      }
      void mutate<AdminProduct>(
        `/api/admin/products/${product.id}`,
        'PATCH',
        patch,
        () => {
          setMode(null)
          setNotice('Ürün bilgileri güncellendi.')
          refreshCatalog()
        },
      )
    } else {
      void mutate<AdminProduct>(
        '/api/admin/products',
        'POST',
        value,
        (created) => {
          setNotice(
            `${created.name} sıfır stokla oluşturuldu. Aşağıdan ilk stok girişini ekleyebilirsin.`,
          )
          setMode({ kind: 'stock', productId: created.id, product: created })
          refreshCatalog()
        },
      )
    }
  }
  function saveCategory(value: { name: string; slug?: string }) {
    if (mode?.kind !== 'category') return
    const category = mode.category
    void mutate<AdminCategory>(
      category
        ? `/api/admin/categories/${category.id}`
        : '/api/admin/categories',
      category ? 'PATCH' : 'POST',
      value,
      () => {
        setMode(null)
        setNotice(category ? 'Kategori güncellendi.' : 'Kategori oluşturuldu.')
        refreshCatalog()
      },
    )
  }
  function toggleProduct(product: AdminProduct) {
    void mutate<AdminProduct>(
      `/api/admin/products/${product.id}`,
      'PATCH',
      { isActive: !product.isActive },
      () => {
        setNotice(
          `${product.name} ${product.isActive ? 'pasife' : 'aktife'} alındı.`,
        )
        refreshCatalog()
      },
    )
  }
  function uploadImage(file: File) {
    if (mode?.kind !== 'image') return
    const product = mode.product
    const body = new FormData()
    body.append('image', file)
    void mutate<AdminProduct>(
      `/api/admin/products/${product.id}/image`,
      'POST',
      body,
      (updated) => {
        setMode({ kind: 'image', product: updated })
        setNotice('Ürün görseli yüklendi.')
        products.refresh()
      },
    )
  }
  function removeImage() {
    if (mode?.kind !== 'image') return
    const product = mode.product
    void mutate<void>(
      `/api/admin/products/${product.id}/image`,
      'DELETE',
      undefined,
      () => {
        setMode({ kind: 'image', product: { ...product, imageUrl: null } })
        setNotice('Ürün görseli kaldırıldı.')
        products.refresh()
      },
    )
  }

  function clearReceiptAttempt(): boolean {
    try {
      localStorage.removeItem(stockReceiptStorageKey(adminId))
    } catch {
      setReceiptPhase('blocked')
      setReceiptError(
        'Stok girişi sonucu alındı fakat işlem kaydı temizlenemedi. Yeni girişten önce işlem kaydını yeniden oku.',
      )
      return false
    }
    pendingRef.current = null
    setPending(null)
    setReceiptPhase('idle')
    setReceiptError('')
    return true
  }
  async function sendReceipt(attempt: StockReceiptAttempt) {
    if (requestRef.current) return
    const controller = new AbortController()
    requestRef.current = controller
    setBusy(true)
    setReceiptPhase('submitting')
    setReceiptError('')
    setFormError('')
    setNotice('')
    const timeout = window.setTimeout(() => controller.abort('timeout'), 25_000)
    try {
      const response = await fetch(
        `/api/admin/products/${attempt.productId}/stock-receipts`,
        {
          method: 'POST',
          credentials: 'same-origin',
          headers: {
            'Content-Type': 'application/json',
            'Idempotency-Key': attempt.key,
          },
          body: JSON.stringify(attempt.body),
          signal: controller.signal,
        },
      )
      if (controller.signal.aborted) throw new Error('İstek tamamlanamadı.')
      if (response.status === 401 || response.status === 403) {
        onDenied()
        return
      }
      if (response.status >= 500 || response.status === 408)
        throw new Error('Stok girişi sonucu belirsiz.')
      if (!response.ok) {
        const message = await apiError(response)
        if (controller.signal.aborted) throw new Error('İstek tamamlanamadı.')
        clearReceiptAttempt()
        setFormError(message)
        products.refresh()
        return
      }
      const receipt: StockReceipt = await response.json()
      if (controller.signal.aborted) throw new Error('İstek tamamlanamadı.')
      setConfirmedReceipt(receipt)
      const cleared = clearReceiptAttempt()
      setNotice(
        `${receipt.productName}: ${receipt.quantity} adet stok girişi kaydedildi. Güncel stok listesi yenileniyor.`,
      )
      if (cleared)
        setMode((current) =>
          current?.kind === 'stock' && current.productId === attempt.productId
            ? null
            : current,
        )
      products.refresh()
      receipts.refresh()
    } catch {
      if (controller.signal.reason === 'unmount') return
      setReceiptPhase('uncertain')
      setReceiptError(
        'Stok girişinin sonucu doğrulanamadı. İstek kaydı korundu; adetleri değiştirmeden aynı girişin sonucunu tekrar kontrol et.',
      )
    } finally {
      window.clearTimeout(timeout)
      if (requestRef.current === controller) {
        requestRef.current = null
        setBusy(false)
      }
    }
  }
  function queueReceipt(productId: number, body: StockReceiptBody) {
    if (requestRef.current || pendingRef.current || receiptPhase === 'blocked')
      return
    const attempt = { productId, key: crypto.randomUUID(), body }
    try {
      localStorage.setItem(
        stockReceiptStorageKey(adminId),
        JSON.stringify(attempt),
      )
    } catch {
      setFormError(
        'Güvenli işlem kaydı oluşturulamadı. Stok girişi gönderilmedi.',
      )
      return
    }
    pendingRef.current = attempt
    setPending(attempt)
    setConfirmedReceipt(null)
    void sendReceipt(attempt)
  }
  function retryReceipt() {
    const attempt = pendingRef.current
    if (attempt && !requestRef.current) void sendReceipt(attempt)
  }
  function rereadReceipt() {
    if (requestRef.current) return
    if (confirmedReceipt) {
      clearReceiptAttempt()
      return
    }
    const restored = restoreStockReceipt(adminId)
    pendingRef.current = restored.attempt
    setPending(restored.attempt)
    setReceiptError(restored.error)
    setReceiptPhase(
      restored.error ? 'blocked' : restored.attempt ? 'uncertain' : 'idle',
    )
    if (restored.attempt)
      setMode({ kind: 'stock', productId: restored.attempt.productId })
  }

  const query = search.trim().toLocaleLowerCase('tr-TR')
  const filtered = products.data.filter(
    (product) =>
      (!query ||
        `${product.name} ${product.slug}`
          .toLocaleLowerCase('tr-TR')
          .includes(query)) &&
      (!categoryFilter || product.category.id === Number(categoryFilter)) &&
      (activeFilter === 'all' ||
        product.isActive === (activeFilter === 'active')),
  )
  const stockProduct =
    mode?.kind === 'stock'
      ? (products.data.find((product) => product.id === mode.productId) ??
        mode.product)
      : undefined
  const imageProduct = mode?.kind === 'image' ? mode.product : undefined

  return (
    <>
      <section
        className="admin-section"
        id="admin-inventory"
        aria-labelledby="admin-inventory-title"
      >
        <div className="admin-section-heading">
          <div>
            <p className="admin-eyebrow">CANLI KATALOG</p>
            <h2 id="admin-inventory-title">Ürün ve stok yönetimi</h2>
          </div>
          <div className="ac-actions">
            <button
              type="button"
              className="search-clear"
              disabled={busy}
              onClick={refreshCatalog}
            >
              Kataloğu yenile
            </button>
            <button
              type="button"
              className="detail-button"
              disabled={busy || categories.data.length === 0}
              onClick={() => openEditor({ kind: 'product', product: null })}
            >
              Yeni ürün ekle
            </button>
          </div>
        </div>
        <p className="admin-section-note">
          Bu bölüm gerçek ürünleri ve stokları gösterir. Ürün düzenleme stok
          adedini değiştirmez; stok artırmak için kayıtlı stok girişi
          kullanılır.
        </p>
        {categories.status === 'ready' && categories.data.length === 0 && (
          <p className="ac-note">
            Ürün eklemeden önce aşağıdan bir kategori oluştur.
          </p>
        )}
        {notice && (
          <p className="ac-notice" role="status">
            {notice}
          </p>
        )}
        {formError && !mode && (
          <p className="account-error" role="alert">
            {formError}
          </p>
        )}
        {(pending || receiptPhase === 'blocked') && (
          <div className="ac-pending" role="status">
            <h3>Bekleyen stok girişi</h3>
            {pending && (
              <p>
                {products.data.find(
                  (product) => product.id === pending.productId,
                )?.name ?? `Ürün #${pending.productId}`}{' '}
                · {pending.body.quantity} adet · Birim maliyet{' '}
                {money(pending.body.unitCost)}
              </p>
            )}
            {receiptError && <p>{receiptError}</p>}
            <div className="ac-actions">
              {pending && (
                <>
                  <button
                    type="button"
                    className="detail-button"
                    disabled={busy}
                    onClick={retryReceipt}
                  >
                    {receiptPhase === 'submitting'
                      ? 'İşlem kontrol ediliyor…'
                      : 'Aynı stok girişini yeniden dene'}
                  </button>
                  <button
                    type="button"
                    className="search-clear"
                    disabled={busy}
                    onClick={() =>
                      setMode({ kind: 'stock', productId: pending.productId })
                    }
                  >
                    Giriş bilgilerini aç
                  </button>
                </>
              )}
              {receiptPhase === 'blocked' && (
                <button
                  type="button"
                  className="search-clear"
                  disabled={busy}
                  onClick={rereadReceipt}
                >
                  İşlem kaydını yeniden oku
                </button>
              )}
            </div>
            <small>
              Sonuç belirsizse aynı işlem anahtarı ve bilgiler kullanılır;
              ikinci stok girişi oluşturulmaz.
            </small>
          </div>
        )}
        {mode && (
          <div className="ac-editor">
            <div className="ac-editor-heading">
              <h3>
                {mode.kind === 'product'
                  ? mode.product
                    ? 'Ürün bilgileri'
                    : 'Yeni ürün'
                  : mode.kind === 'category'
                    ? mode.category
                      ? 'Kategori bilgileri'
                      : 'Yeni kategori'
                    : mode.kind === 'image'
                      ? `${mode.product.name} · Görsel`
                      : 'Stok girişi ekle'}
              </h3>
              <button
                type="button"
                className="search-clear"
                disabled={busy}
                onClick={() => {
                  setMode(null)
                  setFormError('')
                }}
              >
                Kapat
              </button>
            </div>
            {mode.kind === 'product' && (
              <ProductForm
                key={mode.product?.id ?? 'new-product'}
                product={mode.product}
                categories={categories.data}
                busy={busy}
                error={formError}
                onSave={saveProduct}
                onProblem={setFormError}
              />
            )}
            {mode.kind === 'category' && (
              <CategoryForm
                key={mode.category?.id ?? 'new-category'}
                category={mode.category}
                busy={busy}
                error={formError}
                onSave={saveCategory}
              />
            )}
            {mode.kind === 'stock' && (
              <StockForm
                key={mode.productId}
                productId={mode.productId}
                product={stockProduct}
                products={products.data}
                initialBody={
                  pending?.productId === mode.productId
                    ? pending.body
                    : undefined
                }
                locked={Boolean(pending) || receiptPhase === 'blocked'}
                busy={busy}
                error={formError}
                onProductChange={(productId) =>
                  setMode({ kind: 'stock', productId })
                }
                onSave={queueReceipt}
                onProblem={setFormError}
              />
            )}
            {mode.kind === 'image' && imageProduct && (
              <ImageForm
                key={mode.product.id}
                product={imageProduct}
                busy={busy}
                error={formError}
                onUpload={uploadImage}
                onRemove={removeImage}
                onProblem={setFormError}
              />
            )}
          </div>
        )}
        <div className="admin-inventory-stats">
          <div>
            <strong>{products.data.length}</strong>
            <span>Ürün çeşidi</span>
          </div>
          <div>
            <strong>
              {products.data.reduce((sum, product) => sum + product.stock, 0)}
            </strong>
            <span>Toplam stok adedi</span>
          </div>
          <div>
            <strong>
              {
                products.data.filter(
                  (product) => product.stock > 0 && product.stock <= 5,
                ).length
              }
            </strong>
            <span>Azalan stok (1–5)</span>
          </div>
          <div>
            <strong>
              {products.data.filter((product) => product.stock === 0).length}
            </strong>
            <span>Tükenen ürün</span>
          </div>
        </div>
        <div className="ac-filters">
          <label>
            Ürün ara
            <input
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Ürün adı veya bağlantı adı"
            />
          </label>
          <label>
            Kategori
            <select
              value={categoryFilter}
              onChange={(event) => setCategoryFilter(event.target.value)}
            >
              <option value="">Tüm kategoriler</option>
              {categories.data.map((category) => (
                <option key={category.id} value={category.id}>
                  {category.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Durum
            <select
              value={activeFilter}
              onChange={(event) => setActiveFilter(event.target.value)}
            >
              <option value="all">Tümü</option>
              <option value="active">Aktif</option>
              <option value="inactive">Pasif</option>
            </select>
          </label>
        </div>
        <ListMessage status={products.status} retry={products.refresh} />
        {products.status !== 'loading' && filtered.length === 0 ? (
          <p className="ac-note">Filtrelere uygun ürün bulunmuyor.</p>
        ) : (
          filtered.length > 0 && (
            <div
              className="admin-table-scroll"
              tabIndex={0}
              role="region"
              aria-label="Gerçek ürün ve stok listesi"
              aria-busy={products.status === 'loading'}
            >
              <table className="admin-table ac-product-table">
                <caption>
                  {filtered.length} ürün · Güncel stok, birim fiyat ve yönetim
                  işlemleri
                </caption>
                <thead>
                  <tr>
                    <th scope="col">Ürün</th>
                    <th scope="col">Stok</th>
                    <th scope="col">Satış / alış</th>
                    <th scope="col">Birim brüt kâr</th>
                    <th scope="col">Durum</th>
                    <th scope="col">İşlemler</th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((product) => {
                    const margin =
                      product.purchasePrice === null
                        ? null
                        : adminCents(product.price) -
                          adminCents(product.purchasePrice)
                    return (
                      <tr key={product.id}>
                        <th scope="row">
                          <div className="ac-product-cell">
                            {product.imageUrl ? (
                              <img
                                className="ac-thumb"
                                src={product.imageUrl}
                                alt=""
                                loading="lazy"
                              />
                            ) : (
                              <span className="ac-thumb ac-no-image">
                                Görsel yok
                              </span>
                            )}
                            <span>
                              <strong>{product.name}</strong>
                              <small>{product.category.name}</small>
                              <small>{product.slug}</small>
                            </span>
                          </div>
                        </th>
                        <td>
                          <strong>{product.stock} adet</strong>
                          <span
                            className={`admin-stock-tag ${product.stock === 0 ? 'empty' : product.stock <= 5 ? 'low' : 'available'}`}
                          >
                            {product.stock === 0
                              ? 'Tükendi'
                              : product.stock <= 5
                                ? 'Az stok'
                                : 'Stokta'}
                          </span>
                        </td>
                        <td>
                          <strong>{money(product.price)}</strong>
                          <small className="ac-price-note">
                            Alış:{' '}
                            {product.purchasePrice === null
                              ? 'Belirtilmedi'
                              : money(product.purchasePrice)}
                          </small>
                        </td>
                        <td
                          className={
                            margin === null
                              ? ''
                              : margin < 0n
                                ? 'admin-negative'
                                : 'admin-positive'
                          }
                        >
                          {margin === null
                            ? 'Belirtilmedi'
                            : adminMoney(margin)}
                        </td>
                        <td>
                          <span
                            className={`admin-status ${product.isActive ? 'active' : 'inactive'}`}
                          >
                            {product.isActive ? 'Aktif' : 'Pasif'}
                          </span>
                        </td>
                        <td>
                          <div className="ac-row-actions">
                            <button
                              type="button"
                              className="search-clear"
                              disabled={busy}
                              aria-label={`${product.name} ürününü düzenle`}
                              onClick={() =>
                                openEditor({ kind: 'product', product })
                              }
                            >
                              Düzenle
                            </button>
                            <button
                              type="button"
                              className="detail-button"
                              disabled={
                                busy ||
                                Boolean(pending) ||
                                receiptPhase === 'blocked'
                              }
                              aria-label={`${product.name} stok girişi ekle`}
                              onClick={() =>
                                openEditor({
                                  kind: 'stock',
                                  productId: product.id,
                                })
                              }
                            >
                              Stok girişi
                            </button>
                            <button
                              type="button"
                              className="search-clear"
                              disabled={busy}
                              aria-label={`${product.name} görselini yönet`}
                              onClick={() =>
                                openEditor({ kind: 'image', product })
                              }
                            >
                              Görsel
                            </button>
                            <button
                              type="button"
                              className="search-clear"
                              disabled={busy}
                              aria-label={`${product.name} ${product.isActive ? 'pasife' : 'aktife'} al`}
                              onClick={() => toggleProduct(product)}
                            >
                              {product.isActive ? 'Pasife al' : 'Aktife al'}
                            </button>
                          </div>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )
        )}
      </section>

      <section
        className="admin-section"
        id="admin-categories"
        aria-labelledby="admin-categories-title"
      >
        <div className="admin-section-heading">
          <div>
            <p className="admin-eyebrow">GERÇEK KATEGORİLER</p>
            <h2 id="admin-categories-title">Kategori yönetimi</h2>
          </div>
          <div className="ac-actions">
            <button
              type="button"
              className="search-clear"
              disabled={busy}
              onClick={categories.refresh}
            >
              Kategorileri yenile
            </button>
            <button
              type="button"
              className="detail-button"
              disabled={busy}
              onClick={() => {
                openEditor({ kind: 'category', category: null })
                document
                  .getElementById('admin-inventory')
                  ?.scrollIntoView({ behavior: 'smooth', block: 'start' })
              }}
            >
              Yeni kategori ekle
            </button>
          </div>
        </div>
        <p className="admin-section-note">
          Kategori adını düzenleyebilirsin. İçinde ürün bulunan kategoriler
          silinemez; pasif ürünler de bu sayıya dahildir.
        </p>
        <ListMessage status={categories.status} retry={categories.refresh} />
        {deleteCategory && (
          <div className="ac-delete-confirm">
            <p>
              “{deleteCategory.name}” kategorisi silinsin mi? Bu işlem yalnızca
              kategori boşsa tamamlanır.
            </p>
            {formError && (
              <p className="account-error" role="alert">
                {formError}
              </p>
            )}
            <div className="ac-actions">
              <button
                type="button"
                className="ac-danger"
                disabled={busy}
                onClick={() => {
                  void mutate<void>(
                    `/api/admin/categories/${deleteCategory.id}`,
                    'DELETE',
                    undefined,
                    () => {
                      setDeleteCategory(null)
                      setNotice('Boş kategori silindi.')
                      refreshCatalog()
                    },
                  )
                }}
              >
                Kategoriyi sil
              </button>
              <button
                type="button"
                className="search-clear"
                disabled={busy}
                onClick={() => {
                  setDeleteCategory(null)
                  setFormError('')
                }}
              >
                Vazgeç
              </button>
            </div>
          </div>
        )}
        {categories.status !== 'loading' && categories.data.length === 0 ? (
          <p className="ac-note">
            Henüz kategori yok. İlk kategorini ekleyebilirsin.
          </p>
        ) : (
          categories.data.length > 0 && (
            <div
              className="admin-table-scroll"
              tabIndex={0}
              role="region"
              aria-label="Kategori yönetim listesi"
            >
              <table className="admin-table">
                <caption>Kategoriler ve aktif/pasif tüm ürün sayıları</caption>
                <thead>
                  <tr>
                    <th scope="col">Kategori</th>
                    <th scope="col">Bağlantı adı</th>
                    <th scope="col">Ürün sayısı</th>
                    <th scope="col">İşlemler</th>
                  </tr>
                </thead>
                <tbody>
                  {categories.data.map((category) => (
                    <tr key={category.id}>
                      <th scope="row">{category.name}</th>
                      <td>{category.slug}</td>
                      <td>{category.productCount}</td>
                      <td>
                        <div className="ac-row-actions">
                          <button
                            type="button"
                            className="search-clear"
                            disabled={busy}
                            aria-label={`${category.name} kategorisini düzenle`}
                            onClick={() => {
                              openEditor({ kind: 'category', category })
                              document
                                .getElementById('admin-inventory')
                                ?.scrollIntoView({
                                  behavior: 'smooth',
                                  block: 'start',
                                })
                            }}
                          >
                            Düzenle
                          </button>
                          <button
                            type="button"
                            className="ac-danger"
                            disabled={busy || category.productCount > 0}
                            aria-label={`${category.name} kategorisini sil`}
                            onClick={() => {
                              setDeleteCategory(category)
                              setFormError('')
                            }}
                          >
                            Sil
                          </button>
                        </div>
                        {category.productCount > 0 && (
                          <small className="ac-note">
                            Silmek için önce ürünleri başka kategoriye taşı.
                          </small>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        )}
      </section>

      <section
        className="admin-section"
        id="admin-stock-receipts"
        aria-labelledby="admin-stock-receipts-title"
      >
        <div className="admin-section-heading">
          <div>
            <p className="admin-eyebrow">GERÇEK STOK HAREKETLERİ</p>
            <h2 id="admin-stock-receipts-title">Stok giriş geçmişi</h2>
          </div>
          <button
            type="button"
            className="search-clear"
            disabled={busy}
            onClick={receipts.refresh}
          >
            Girişleri yenile
          </button>
        </div>
        <p className="admin-section-note">
          Bu kayıtlar gerçek stok girişleridir. Aşağıdaki demo alım kayıtlarıyla
          karıştırılmaz; en yeni 100 giriş gösterilir.
        </p>
        <label className="ac-receipt-filter">
          Ürüne göre filtrele
          <select
            value={receiptFilter}
            onChange={(event) => setReceiptFilter(event.target.value)}
          >
            <option value="">Tüm ürünler</option>
            {products.data.map((product) => (
              <option key={product.id} value={product.id}>
                {product.name}
              </option>
            ))}
          </select>
        </label>
        <ListMessage status={receipts.status} retry={receipts.refresh} />
        {receipts.status !== 'loading' && receipts.data.length === 0 ? (
          <p className="ac-note">Henüz kayıtlı stok girişi yok.</p>
        ) : (
          <div className="ac-receipts">
            {receipts.data.map((receipt) => (
              <details className="ac-receipt" key={receipt.id}>
                <summary>
                  <span>
                    <strong>{receipt.productName}</strong>
                    <small>
                      {receiptDate(receipt.createdAt)} · {receipt.quantity} adet
                    </small>
                  </span>
                  <strong>{money(receipt.totalCost)}</strong>
                </summary>
                <dl>
                  <div>
                    <dt>Giriş numarası</dt>
                    <dd className="ac-record-id">{receipt.id}</dd>
                  </div>
                  <div>
                    <dt>Birim alış maliyeti</dt>
                    <dd>{money(receipt.unitCost)}</dd>
                  </div>
                  <div>
                    <dt>Giriş anındaki stok</dt>
                    <dd>
                      {receipt.stockBefore} → {receipt.stockAfter} adet
                    </dd>
                  </div>
                  <div>
                    <dt>Tedarikçi</dt>
                    <dd>{receipt.supplier ?? 'Belirtilmedi'}</dd>
                  </div>
                  <div>
                    <dt>Kaydeden yönetici</dt>
                    <dd>{receipt.createdBy.name}</dd>
                  </div>
                  {receipt.note && (
                    <div>
                      <dt>Not</dt>
                      <dd>{receipt.note}</dd>
                    </div>
                  )}
                </dl>
              </details>
            ))}
          </div>
        )}
      </section>
    </>
  )
}
function AdminCatalogManager({ adminId }: { adminId: number }) {
  const [denied, setDenied] = useState(false)
  const deny = useCallback(() => setDenied(true), [])
  if (denied)
    return (
      <section className="admin-section">
        <p className="account-error" role="alert">
          Yönetici oturumun geçerli değil. Ürün ve stok bilgileri kapatıldı.
          Çıkış yapıp yönetici hesabınla tekrar giriş yap.
        </p>
      </section>
    )
  return <CatalogWorkspace adminId={adminId} onDenied={deny} />
}
export default AdminCatalogManager
