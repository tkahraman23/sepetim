import { useEffect, useRef, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import { adminCents, adminMoney } from '../admin-money.ts'
import './AdminDashboard.css'

type AdminProduct = {
  id: number
  name: string
  slug: string
  price: string
  purchasePrice: string | null
  stock: number
  isActive: boolean
  category: { id: number; name: string; slug: string }
}

type DailySale = {
  date: string
  revenue: string
  cost: string
  grossProfit: string
  quantity: number
  orderCount: number
}

type DemoReport = {
  isDemo: true
  currency: 'TRY'
  period: { from: string; to: string }
  summary: {
    revenue: string
    cost: string
    grossProfit: string
    soldQuantity: number
    orderCount: number
  }
  dailySales: DailySale[]
  recentSales: {
    id: string
    date: string
    customer: string
    items: {
      productName: string
      quantity: number
      unitPrice: string
      unitCost: string
    }[]
    total: string
    cost: string
    grossProfit: string
  }[]
  purchases: {
    id: string
    date: string
    supplier: string
    status: 'DELIVERED' | 'PENDING'
    items: { productName: string; quantity: number; unitCost: string }[]
    total: string
  }[]
}

type Resource<T> =
  | { status: 'loading' }
  | { status: 'success'; data: T }
  | { status: 'error' }
  | { status: 'forbidden' }

function useAdminResource<T>(url: string) {
  const [state, setState] = useState<Resource<T>>({ status: 'loading' })
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    async function load() {
      setState({ status: 'loading' })
      try {
        const response = await fetch(url, {
          credentials: 'same-origin',
          cache: 'no-store',
          signal: controller.signal,
        })
        if (controller.signal.aborted) return
        if (response.status === 401 || response.status === 403) {
          setState({ status: 'forbidden' })
          return
        }
        if (!response.ok) throw new Error('Yönetim verileri yüklenemedi.')
        const data: T = await response.json()
        if (!controller.signal.aborted) setState({ status: 'success', data })
      } catch {
        if (!controller.signal.aborted) setState({ status: 'error' })
      }
    }
    void load()
    return () => controller.abort()
  }, [url, attempt])

  return { state, setState, retry: () => setAttempt((value) => value + 1) }
}

function dateLabel(value: string, short = false) {
  const date = /^\d{4}-\d{2}-\d{2}$/u.test(value)
    ? new Date(`${value}T12:00:00`)
    : new Date(value)
  return new Intl.DateTimeFormat(
    'tr-TR',
    short
      ? { day: 'numeric', month: 'short' }
      : { day: 'numeric', month: 'long', year: 'numeric' },
  ).format(date)
}

function money(value: string) {
  return adminMoney(adminCents(value))
}

function LoadMessage({
  state,
  retry,
}: {
  state: Resource<unknown>
  retry: () => void
}) {
  if (state.status === 'success') return null
  if (state.status === 'loading')
    return (
      <p className="admin-loading" role="status">
        Veriler yükleniyor…
      </p>
    )
  if (state.status === 'forbidden')
    return (
      <p className="account-error" role="alert">
        Yönetici oturumun geçerli değil. Çıkış yapıp yönetici hesabınla tekrar
        giriş yap.
      </p>
    )
  return (
    <div className="admin-load-error" role="alert">
      <p>Veriler yüklenemedi. Sunucu bağlantını kontrol edip tekrar dene.</p>
      <button className="search-clear" type="button" onClick={retry}>
        Tekrar dene
      </button>
    </div>
  )
}

function PurchasePriceEditor({
  product,
  onSaved,
  onDenied,
}: {
  product: AdminProduct
  onSaved: (product: AdminProduct) => void
  onDenied: () => void
}) {
  const [value, setValue] = useState(product.purchasePrice ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const requestRef = useRef<AbortController | null>(null)
  useEffect(() => () => requestRef.current?.abort(), [])

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (requestRef.current) return
    const normalized = value
      .trim()
      .replace(',', '.')
      .replace(/^0+(?=\d)/u, '')
    if (normalized && !/^\d{1,8}(?:\.\d{1,2})?$/u.test(normalized)) {
      setError('0–99.999.999,99 arasında, en fazla iki ondalıklı tutar gir.')
      return
    }
    const controller = new AbortController()
    requestRef.current = controller
    setBusy(true)
    setError('')
    try {
      const response = await fetch(
        `/api/admin/products/${product.id}/purchase-price`,
        {
          method: 'PATCH',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ purchasePrice: normalized || null }),
          signal: controller.signal,
        },
      )
      if (controller.signal.aborted) return
      if (response.status === 401 || response.status === 403) {
        onDenied()
        return
      }
      if (!response.ok) throw new Error('Kaydetme başarısız.')
      const updated: AdminProduct = await response.json()
      if (!controller.signal.aborted) onSaved(updated)
    } catch {
      if (!controller.signal.aborted)
        setError('Alış fiyatı kaydedilemedi. Lütfen tekrar dene.')
    } finally {
      if (!controller.signal.aborted) {
        requestRef.current = null
        setBusy(false)
      }
    }
  }

  return (
    <form
      className="admin-price-form"
      onSubmit={(event) => {
        void submit(event)
      }}
    >
      <div>
        <input
          aria-label={`${product.name} alış fiyatı`}
          inputMode="decimal"
          maxLength={11}
          value={value}
          disabled={busy}
          placeholder="Belirtilmedi"
          onChange={(event) => {
            setValue(event.target.value)
            setError('')
          }}
        />
        <button className="detail-button" type="submit" disabled={busy}>
          {busy ? 'Kaydediliyor…' : 'Kaydet'}
        </button>
      </div>
      {error && (
        <p className="account-error" role="alert">
          {error}
        </p>
      )}
    </form>
  )
}

function SalesCharts({ days }: { days: DailySale[] }) {
  const maxSales = Math.max(
    1,
    ...days.flatMap((day) => [
      Number(adminCents(day.revenue)),
      Number(adminCents(day.cost)),
    ]),
  )
  const maxProfit = Math.max(
    1,
    ...days.map((day) => Math.abs(Number(adminCents(day.grossProfit)))),
  )

  return (
    <>
      <div className="admin-chart-grid">
        <figure className="admin-chart">
          <figcaption>Günlük satış ve ürün maliyeti</figcaption>
          <p className="admin-chart-legend">
            <span className="admin-legend-dot revenue" /> Ciro{' '}
            <span className="admin-legend-dot cost" /> Ürün maliyeti
          </p>
          <div className="admin-sales-chart" aria-hidden="true">
            {days.map((day) => (
              <div className="admin-chart-day" key={day.date}>
                <div className="admin-sales-bars">
                  <span
                    className="revenue"
                    style={{
                      height: `${(Number(adminCents(day.revenue)) / maxSales) * 100}%`,
                    }}
                    title={`Ciro: ${money(day.revenue)}`}
                  />
                  <span
                    className="cost"
                    style={{
                      height: `${(Number(adminCents(day.cost)) / maxSales) * 100}%`,
                    }}
                    title={`Maliyet: ${money(day.cost)}`}
                  />
                </div>
                <span className="admin-chart-date">
                  {dateLabel(day.date, true)}
                </span>
              </div>
            ))}
          </div>
        </figure>
        <figure className="admin-chart">
          <figcaption>Günlük brüt kâr / zarar</figcaption>
          <p className="admin-chart-legend">
            <span className="admin-legend-dot profit" /> Kâr{' '}
            <span className="admin-legend-dot loss" /> Zarar · çizgi: ₺0
          </p>
          <div className="admin-profit-chart" aria-hidden="true">
            {days.map((day) => {
              const profit = Number(adminCents(day.grossProfit))
              return (
                <div className="admin-chart-day" key={day.date}>
                  <div className="admin-profit-track">
                    <span
                      className={profit < 0 ? 'loss' : 'profit'}
                      style={{
                        height: `${(Math.abs(profit) / maxProfit) * 48}%`,
                        ...(profit < 0 ? { top: '50%' } : { bottom: '50%' }),
                      }}
                      title={money(day.grossProfit)}
                    />
                  </div>
                  <span className="admin-chart-date">
                    {dateLabel(day.date, true)}
                  </span>
                </div>
              )
            })}
          </div>
        </figure>
      </div>
      <details className="admin-chart-details">
        <summary>Grafik verilerini tablo olarak göster</summary>
        <div
          className="admin-table-scroll"
          tabIndex={0}
          role="region"
          aria-label="Günlük demo satış verileri"
        >
          <table className="admin-table">
            <caption>Grafiklerdeki örnek günlük tutarlar</caption>
            <thead>
              <tr>
                <th scope="col">Gün</th>
                <th scope="col">Ciro</th>
                <th scope="col">Ürün maliyeti</th>
                <th scope="col">Brüt kâr / zarar</th>
                <th scope="col">Satılan adet</th>
              </tr>
            </thead>
            <tbody>
              {days.map((day) => (
                <tr key={day.date}>
                  <th scope="row">{dateLabel(day.date)}</th>
                  <td>{money(day.revenue)}</td>
                  <td>{money(day.cost)}</td>
                  <td
                    className={
                      adminCents(day.grossProfit) < 0n
                        ? 'admin-negative'
                        : 'admin-positive'
                    }
                  >
                    {money(day.grossProfit)}
                  </td>
                  <td>{day.quantity}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </>
  )
}

function AdminDashboard({ accountControls }: { accountControls: ReactNode }) {
  const products = useAdminResource<AdminProduct[]>('/api/admin/products')
  const report = useAdminResource<DemoReport>('/api/admin/reports/demo')
  const [notice, setNotice] = useState('')
  const inventory =
    products.state.status === 'success' ? products.state.data : []
  const demo = report.state.status === 'success' ? report.state.data : null

  function saved(updated: AdminProduct) {
    products.setState((current) =>
      current.status === 'success'
        ? {
            status: 'success',
            data: current.data.map((product) =>
              product.id === updated.id ? updated : product,
            ),
          }
        : current,
    )
    setNotice(`${updated.name} alış fiyatı güncellendi.`)
  }

  return (
    <main className="admin-dashboard">
      <header className="admin-header">
        <div>
          <p className="admin-eyebrow">SEPETİM · YÖNETİM</p>
          <h1>Mağazana genel bakış</h1>
          <p>Stoklarını takip et, ürün maliyetlerini yönet.</p>
        </div>
        <span className="admin-live-badge">Yönetici paneli</span>
      </header>
      {accountControls}
      <nav className="admin-nav" aria-label="Yönetim bölümleri">
        <a href="#admin-inventory">Ürün ve stok</a>
        <a href="#admin-report">Satış analizi</a>
        <a href="#admin-purchases">Geçmiş alımlar</a>
      </nav>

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
          <button
            type="button"
            className="search-clear"
            onClick={products.retry}
          >
            Stokları yenile
          </button>
        </div>
        <p className="admin-section-note">
          Bu bölüm veritabanındaki gerçek ürünleri gösterir. Alış fiyatları
          yalnızca yöneticilere açıktır. Boş bırakıp kaydederek belirtilen alış
          fiyatını kaldırabilirsin.
        </p>
        <LoadMessage state={products.state} retry={products.retry} />
        <p className="admin-save-notice" role="status">
          {notice}
        </p>
        {products.state.status === 'success' && (
          <>
            <div className="admin-inventory-stats">
              <div>
                <strong>{inventory.length}</strong>
                <span>Ürün çeşidi</span>
              </div>
              <div>
                <strong>
                  {inventory.reduce(
                    (total, product) => total + product.stock,
                    0,
                  )}
                </strong>
                <span>Toplam stok adedi</span>
              </div>
              <div>
                <strong>
                  {
                    inventory.filter(
                      (product) => product.stock > 0 && product.stock <= 5,
                    ).length
                  }
                </strong>
                <span>Azalan stok (1–5)</span>
              </div>
              <div>
                <strong>
                  {inventory.filter((product) => product.stock === 0).length}
                </strong>
                <span>Tükenen ürün</span>
              </div>
            </div>
            {inventory.length === 0 ? (
              <p>Henüz ürün bulunmuyor.</p>
            ) : (
              <div
                className="admin-table-scroll"
                tabIndex={0}
                role="region"
                aria-label="Ürün stok ve fiyat listesi"
              >
                <table className="admin-table admin-product-table">
                  <caption>
                    Güncel ürünler, stok adetleri ve birim fiyatları
                  </caption>
                  <thead>
                    <tr>
                      <th scope="col">Ürün</th>
                      <th scope="col">Stok</th>
                      <th scope="col">Satış fiyatı</th>
                      <th scope="col">Alış fiyatı</th>
                      <th scope="col">Birim brüt kâr</th>
                      <th scope="col">Durum</th>
                    </tr>
                  </thead>
                  <tbody>
                    {inventory.map((product) => {
                      const margin =
                        product.purchasePrice === null
                          ? null
                          : adminCents(product.price) -
                            adminCents(product.purchasePrice)
                      return (
                        <tr key={product.id}>
                          <th scope="row">
                            <span className="admin-product-name">
                              {product.name}
                            </span>
                            <span className="admin-product-category">
                              {product.category.name}
                            </span>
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
                          <td>{money(product.price)}</td>
                          <td>
                            <PurchasePriceEditor
                              key={`${product.id}:${product.purchasePrice}`}
                              product={product}
                              onSaved={saved}
                              onDenied={() =>
                                products.setState({ status: 'forbidden' })
                              }
                            />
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
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}
      </section>

      <section
        className="admin-section admin-demo-section"
        id="admin-report"
        aria-labelledby="admin-report-title"
      >
        <div className="admin-section-heading">
          <div>
            <p className="admin-eyebrow">ÖRNEK RAPORLAR</p>
            <h2 id="admin-report-title">
              Satış ve kârlılık <span className="admin-demo-badge">DEMO</span>
            </h2>
          </div>
          <button type="button" className="search-clear" onClick={report.retry}>
            Raporu yenile
          </button>
        </div>
        <p className="admin-demo-note">
          Bu rapordaki satışlar ve alımlar örnektir. Örnek hareketler gerçek
          stokları değiştirmez. Brüt kâr = satış − ürün maliyeti; işletme
          giderleri dahil değildir.
        </p>
        <LoadMessage state={report.state} retry={report.retry} />
        {demo && (
          <>
            <p className="admin-period">
              {dateLabel(demo.period.from)} – {dateLabel(demo.period.to)}
            </p>
            <div className="admin-kpis">
              <article>
                <span>Demo ciro</span>
                <strong>{money(demo.summary.revenue)}</strong>
                <small>{demo.summary.orderCount} örnek sipariş</small>
              </article>
              <article>
                <span>Demo ürün maliyeti</span>
                <strong>{money(demo.summary.cost)}</strong>
                <small>Satılan ürünlerin maliyeti</small>
              </article>
              <article>
                <span>Demo brüt kâr / zarar</span>
                <strong
                  className={
                    adminCents(demo.summary.grossProfit) < 0n
                      ? 'admin-negative'
                      : 'admin-positive'
                  }
                >
                  {money(demo.summary.grossProfit)}
                </strong>
                <small>İşletme giderleri hariç</small>
              </article>
              <article>
                <span>Demo satılan ürün</span>
                <strong>{demo.summary.soldQuantity} adet</strong>
                <small>Son 7 günlük örnek hareket</small>
              </article>
            </div>
            <SalesCharts days={demo.dailySales} />
            <h3>
              Son satışlar <span className="admin-demo-badge">DEMO</span>
            </h3>
            <div
              className="admin-table-scroll"
              tabIndex={0}
              role="region"
              aria-label="Örnek son satışlar"
            >
              <table className="admin-table">
                <caption>
                  Gerçek sipariş kaydı oluşturmayan örnek satışlar
                </caption>
                <thead>
                  <tr>
                    <th scope="col">Sipariş</th>
                    <th scope="col">Tarih</th>
                    <th scope="col">Örnek müşteri</th>
                    <th scope="col">Ürünler</th>
                    <th scope="col">Tutar</th>
                    <th scope="col">Brüt kâr / zarar</th>
                  </tr>
                </thead>
                <tbody>
                  {demo.recentSales.map((sale) => (
                    <tr key={sale.id}>
                      <th scope="row">{sale.id}</th>
                      <td>{dateLabel(sale.date, true)}</td>
                      <td>{sale.customer}</td>
                      <td>
                        {sale.items
                          .map(
                            (item) => `${item.quantity} × ${item.productName}`,
                          )
                          .join(', ')}
                      </td>
                      <td>{money(sale.total)}</td>
                      <td
                        className={
                          adminCents(sale.grossProfit) < 0n
                            ? 'admin-negative'
                            : 'admin-positive'
                        }
                      >
                        {money(sale.grossProfit)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>

      <section
        className="admin-section admin-demo-section"
        id="admin-purchases"
        aria-labelledby="admin-purchases-title"
      >
        <div className="admin-section-heading">
          <div>
            <p className="admin-eyebrow">TEDARİK GEÇMİŞİ</p>
            <h2 id="admin-purchases-title">
              Geçmiş alımlar <span className="admin-demo-badge">DEMO</span>
            </h2>
          </div>
        </div>
        <p className="admin-section-note">
          Tedarikçiler ve alım kayıtları örnektir; gerçek fatura veya stok
          girişi oluşturmaz. Kaydı açarak ürün, adet ve alış fiyatı detaylarını
          görebilirsin.
        </p>
        <LoadMessage state={report.state} retry={report.retry} />
        {demo && (
          <div className="admin-purchase-list">
            {demo.purchases.map((purchase) => (
              <details className="admin-purchase" key={purchase.id}>
                <summary>
                  <span>
                    <strong>{purchase.supplier}</strong>
                    <small>
                      {purchase.id} · {dateLabel(purchase.date)}
                    </small>
                  </span>
                  <span
                    className={`admin-status ${purchase.status === 'DELIVERED' ? 'active' : 'pending'}`}
                  >
                    {purchase.status === 'DELIVERED'
                      ? 'Teslim alındı'
                      : 'Bekliyor'}
                  </span>
                  <strong>{money(purchase.total)}</strong>
                </summary>
                <div className="admin-table-scroll">
                  <table className="admin-table">
                    <caption>{purchase.id} örnek alım kalemleri</caption>
                    <thead>
                      <tr>
                        <th scope="col">Ürün</th>
                        <th scope="col">Adet</th>
                        <th scope="col">Birim alış fiyatı</th>
                        <th scope="col">Toplam</th>
                      </tr>
                    </thead>
                    <tbody>
                      {purchase.items.map((item, index) => (
                        <tr key={`${purchase.id}:${index}`}>
                          <th scope="row">{item.productName}</th>
                          <td>{item.quantity}</td>
                          <td>{money(item.unitCost)}</td>
                          <td>
                            {adminMoney(
                              adminCents(item.unitCost) * BigInt(item.quantity),
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </details>
            ))}
          </div>
        )}
      </section>
    </main>
  )
}

export default AdminDashboard
