import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { adminCents, adminMoney } from '../admin-money.ts'
import './AdminDashboard.css'
import AdminCatalogManager from './AdminCatalogManager.tsx'
import AdminOrdersPanel from './AdminOrdersPanel.tsx'
import BrandLogo from './BrandLogo.tsx'

const REPORT_DAYS = [7, 30, 90] as const
type ReportDays = (typeof REPORT_DAYS)[number]

type SalesMetrics = {
  revenue: string
  knownCost: string
  knownGrossProfit: string
  unknownCostRevenue: string
  orderCount: number
  soldQuantity: number
  unknownCostQuantity: number
}

type DailySale = SalesMetrics & { date: string }

type SalesReportData = {
  currency: 'TRY'
  timeZone: 'Europe/Istanbul'
  period: { days: ReportDays; from: string; to: string }
  summary: SalesMetrics
  dailySales: DailySale[]
}

type ReportState =
  | { status: 'loading' | 'error' | 'forbidden' }
  | { status: 'ready'; data: SalesReportData }

const dateFormat = new Intl.DateTimeFormat('tr-TR', {
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  timeZone: 'Europe/Istanbul',
})
const axisFormat = new Intl.DateTimeFormat('tr-TR', {
  day: 'numeric',
  month: 'short',
  timeZone: 'Europe/Istanbul',
})

function dateLabel(value: string, short = false) {
  return (short ? axisFormat : dateFormat).format(
    new Date(`${value}T12:00:00Z`),
  )
}

function money(value: string) {
  return adminMoney(adminCents(value))
}

function hasKnownCost(metrics: SalesMetrics) {
  return (
    metrics.soldQuantity === 0 ||
    metrics.unknownCostQuantity < metrics.soldQuantity
  )
}

function profitClass(value: string) {
  const cents = adminCents(value)
  return cents === 0n
    ? undefined
    : cents < 0n
      ? 'admin-negative'
      : 'admin-positive'
}

function SalesAxis({ days }: { days: DailySale[] }) {
  return (
    <div className="admin-chart-axis" aria-hidden="true">
      {[days[0], days[Math.floor(days.length / 2)], days.at(-1)].map((day) =>
        day ? <span key={day.date}>{dateLabel(day.date, true)}</span> : null,
      )}
    </div>
  )
}

function SalesCharts({ days }: { days: DailySale[] }) {
  const maxSales = Math.max(
    1,
    ...days.flatMap((day) => [
      Number(adminCents(day.revenue)),
      Number(adminCents(day.knownCost)),
    ]),
  )
  const maxProfit = Math.max(
    1,
    ...days.map((day) => Math.abs(Number(adminCents(day.knownGrossProfit)))),
  )
  const columns = {
    gridTemplateColumns: `repeat(${days.length}, minmax(0, 1fr))`,
  }

  return (
    <>
      <div
        className={`admin-chart-grid${days.length > 7 ? ' admin-chart-grid-wide' : ''}`}
      >
        <figure className="admin-chart">
          <figcaption>Günlük ciro ve bilinen ürün maliyeti</figcaption>
          <p className="admin-chart-legend">
            <span className="admin-legend-dot revenue" /> Ciro
            <span className="admin-legend-dot cost" /> Bilinen maliyet
          </p>
          <div className="admin-sales-chart" style={columns} aria-hidden="true">
            {days.map((day) => (
              <div className="admin-chart-day" key={day.date}>
                <div
                  className="admin-sales-bars"
                  title={
                    `${dateLabel(day.date)} · Ciro ${money(day.revenue)} · ` +
                    (hasKnownCost(day)
                      ? `Bilinen maliyet ${money(day.knownCost)}`
                      : 'Maliyet bilinmiyor')
                  }
                >
                  <span
                    className="revenue"
                    style={{
                      height: `${(Number(adminCents(day.revenue)) / maxSales) * 100}%`,
                    }}
                  />
                  {hasKnownCost(day) && (
                    <span
                      className="cost"
                      style={{
                        height: `${(Number(adminCents(day.knownCost)) / maxSales) * 100}%`,
                      }}
                    />
                  )}
                </div>
              </div>
            ))}
          </div>
          <SalesAxis days={days} />
        </figure>
        <figure className="admin-chart">
          <figcaption>
            Günlük brüt kâr / zarar (maliyeti bilinen ürünler)
          </figcaption>
          <p className="admin-chart-legend">
            <span className="admin-legend-dot profit" /> Kâr
            <span className="admin-legend-dot loss" /> Zarar · çizgi ₺0
          </p>
          <div
            className="admin-profit-chart"
            style={columns}
            aria-hidden="true"
          >
            {days.map((day) => {
              const profit = Number(adminCents(day.knownGrossProfit))
              return (
                <div className="admin-chart-day" key={day.date}>
                  <div
                    className="admin-profit-track"
                    title={
                      `${dateLabel(day.date)} · ` +
                      (hasKnownCost(day)
                        ? money(day.knownGrossProfit)
                        : 'Maliyet bilinmiyor')
                    }
                  >
                    {hasKnownCost(day) && (
                      <span
                        className={profit < 0 ? 'loss' : 'profit'}
                        style={{
                          height: `${(Math.abs(profit) / maxProfit) * 48}%`,
                          ...(profit < 0 ? { top: '50%' } : { bottom: '50%' }),
                        }}
                      />
                    )}
                  </div>
                </div>
              )
            })}
          </div>
          <SalesAxis days={days} />
        </figure>
      </div>
      <details className="admin-chart-details">
        <summary>Günlük verileri tablo olarak göster</summary>
        <div
          className="admin-table-scroll"
          tabIndex={0}
          role="region"
          aria-label="Günlük test satış verileri"
        >
          <table className="admin-table">
            <caption>Ödemesi onaylanan test siparişleri</caption>
            <thead>
              <tr>
                <th scope="col">Gün</th>
                <th scope="col">Ciro</th>
                <th scope="col">Bilinen ürün maliyeti</th>
                <th scope="col">Bilinen brüt kâr / zarar</th>
                <th scope="col">Satılan adet</th>
                <th scope="col">Maliyeti bilinmeyen adet</th>
              </tr>
            </thead>
            <tbody>
              {days.map((day) => {
                const costKnown = hasKnownCost(day)
                return (
                  <tr key={day.date}>
                    <th scope="row">{dateLabel(day.date)}</th>
                    <td>{money(day.revenue)}</td>
                    <td>{costKnown ? money(day.knownCost) : 'Bilinmiyor'}</td>
                    <td
                      className={
                        costKnown
                          ? profitClass(day.knownGrossProfit)
                          : undefined
                      }
                    >
                      {costKnown ? money(day.knownGrossProfit) : 'Bilinmiyor'}
                    </td>
                    <td>{day.soldQuantity}</td>
                    <td>{day.unknownCostQuantity}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </details>
    </>
  )
}

function ReportResults({ report }: { report: SalesReportData }) {
  const { period, summary, dailySales } = report
  const costKnown = hasKnownCost(summary)

  return (
    <>
      <p className="admin-period">
        {dateLabel(period.from)} – {dateLabel(period.to)} · Türkiye saati
      </p>
      {summary.orderCount === 0 ? (
        <p>Bu dönemde ödemesi onaylanmış test siparişi yok.</p>
      ) : (
        <>
          <div className="admin-kpis">
            <article>
              <span>Test cirosu</span>
              <strong>{money(summary.revenue)}</strong>
              <small>{summary.orderCount} onaylanmış sipariş</small>
            </article>
            <article>
              <span>Bilinen ürün maliyeti</span>
              <strong>
                {costKnown ? money(summary.knownCost) : 'Bilinmiyor'}
              </strong>
              <small>Sipariş anındaki ürün maliyetleri</small>
            </article>
            <article>
              <span>Bilinen brüt kâr / zarar</span>
              <strong
                className={
                  costKnown ? profitClass(summary.knownGrossProfit) : undefined
                }
              >
                {costKnown ? money(summary.knownGrossProfit) : 'Bilinmiyor'}
              </strong>
              <small>
                Maliyeti bilinen ürünlerden, işletme giderleri hariç
              </small>
            </article>
            <article>
              <span>Satılan ürün</span>
              <strong>{summary.soldQuantity} adet</strong>
              <small>Son {period.days} gün</small>
            </article>
          </div>
          {summary.unknownCostQuantity > 0 && (
            <p className="admin-demo-note">
              {summary.unknownCostQuantity} ürün adedinin sipariş anındaki
              maliyet kaydı eksik. Bu ürünlerin{' '}
              {money(summary.unknownCostRevenue)} tutarındaki satışı ciroya
              dahil. Maliyet ve brüt kâr yalnızca maliyeti bilinen ürünleri
              kapsar.
            </p>
          )}
          <SalesCharts days={dailySales} />
        </>
      )}
    </>
  )
}

function SalesReport() {
  const [days, setDays] = useState<ReportDays>(30)
  const [attempt, setAttempt] = useState(0)
  const [state, setState] = useState<ReportState>({ status: 'loading' })

  useEffect(() => {
    const controller = new AbortController()
    void fetch(`/api/admin/reports/sales?days=${days}`, {
      credentials: 'same-origin',
      cache: 'no-store',
      signal: controller.signal,
    })
      .then(async (response): Promise<ReportState> => {
        if (response.status === 401 || response.status === 403)
          return { status: 'forbidden' }
        if (!response.ok) return { status: 'error' }
        return { status: 'ready', data: await response.json() }
      })
      .then(
        (result) => {
          if (!controller.signal.aborted) setState(result)
        },
        () => {
          if (!controller.signal.aborted) setState({ status: 'error' })
        },
      )
    return () => controller.abort()
  }, [days, attempt])

  return (
    <section
      className="admin-section"
      id="admin-report"
      aria-labelledby="admin-report-title"
    >
      <div className="admin-section-heading">
        <div>
          <p className="admin-eyebrow">SATIŞ RAPORU</p>
          <h2 id="admin-report-title">
            Satış ve kârlılık <span className="admin-demo-badge">TEST</span>
          </h2>
        </div>
        <div className="admin-report-controls">
          <label htmlFor="admin-report-days">Dönem</label>
          <select
            id="admin-report-days"
            value={days}
            onChange={(event) => {
              const next = REPORT_DAYS.find(
                (option) => String(option) === event.target.value,
              )
              if (next === undefined || next === days) return
              setState({ status: 'loading' })
              setDays(next)
            }}
          >
            {REPORT_DAYS.map((option) => (
              <option key={option} value={option}>
                Son {option} gün
              </option>
            ))}
          </select>
          <button
            type="button"
            className="search-clear"
            disabled={state.status === 'loading'}
            onClick={() => {
              setState({ status: 'loading' })
              setAttempt((value) => value + 1)
            }}
          >
            {state.status === 'error' ? 'Tekrar dene' : 'Raporu yenile'}
          </button>
        </div>
      </div>
      <p className="admin-section-note">
        Veriler Sepetim’deki ödemesi onaylanmış Sandbox ve simülasyon
        siparişlerinden gelir. Brüt kâr, maliyeti bilinen ürünlerin satış
        tutarından ürün maliyeti çıkarılarak hesaplanır.
        Tam iadesi tamamlanan siparişler satış toplamlarından düşülür.
      </p>
      {state.status === 'loading' && (
        <p className="admin-loading" role="status">
          Rapor yükleniyor…
        </p>
      )}
      {state.status === 'error' && (
        <p className="account-error" role="alert">
          Satış raporu yüklenemedi.
        </p>
      )}
      {state.status === 'forbidden' && (
        <p className="account-error" role="alert">
          Satış raporunu görmek için yönetici hesabıyla giriş yap.
        </p>
      )}
      {state.status === 'ready' && <ReportResults report={state.data} />}
    </section>
  )
}

function AdminDashboard({
  accountControls,
  adminId,
}: {
  accountControls: ReactNode
  adminId: number
}) {
  return (
    <main className="admin-dashboard">
      <header className="admin-header">
        <div className="admin-brand-heading">
          <BrandLogo />
          <div>
            <h1>Mağazana genel bakış</h1>
            <p>Stoklarını takip et, ürün maliyetlerini yönet.</p>
          </div>
        </div>
        <span className="admin-live-badge">Yönetici paneli</span>
      </header>
      {accountControls}
      <nav className="admin-nav" aria-label="Yönetim bölümleri">
        <a href="#admin-inventory">Ürün ve stok</a>
        <a href="#admin-orders">Siparişler</a>
        <a href="#admin-categories">Kategoriler</a>
        <a href="#admin-stock-receipts">Gerçek stok girişleri</a>
        <a href="#admin-report">Satış raporu</a>
      </nav>

      <AdminOrdersPanel />
      <AdminCatalogManager adminId={adminId} />
      <SalesReport />
    </main>
  )
}

export default AdminDashboard
