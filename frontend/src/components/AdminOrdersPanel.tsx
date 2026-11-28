import { useEffect, useRef, useState } from 'react'
import { formatCents, priceInCents } from '../cart.ts'
import { demoDeliveryLabel, orderStatusLabel } from '../orders.ts'
import type { Order } from '../orders.ts'
import DemoDeliveryProgress from './DemoDeliveryProgress.tsx'

type AdminOrder = Order & {
  customer: { id: number; name: string }
  sandboxPaymentId?: string
}
type OrderAction = 'reconcile' | 'refund/verify'
type State =
  | { status: 'loading' | 'denied' }
  | { status: 'ready' | 'error'; orders: AdminOrder[] }
type RefreshStatus = 'idle' | 'loading' | 'success' | 'error'
type OrderFeedback = { orderId: string; message: string; error: boolean }

const dateFormat = new Intl.DateTimeFormat('tr-TR', {
  dateStyle: 'short',
  timeStyle: 'short',
})

export default function AdminOrdersPanel() {
  const [state, setState] = useState<State>({ status: 'loading' })
  const [refresh, setRefresh] = useState<RefreshStatus>('idle')
  const [pending, setPending] = useState<{
    orderId: string
    action: OrderAction
  } | null>(null)
  const [feedback, setFeedback] = useState<OrderFeedback | null>(null)
  const actionRef = useRef<AbortController | null>(null)
  const listRef = useRef<{
    load: (manual?: boolean) => Promise<void>
    stop: () => void
  } | null>(null)

  useEffect(() => () => actionRef.current?.abort('unmount'), [])

  useEffect(() => {
    let active: AbortController | null = null
    let timer: ReturnType<typeof setTimeout> | undefined
    let manualPending = false

    function stop() {
      clearTimeout(timer)
      active?.abort()
      active = null
      manualPending = false
    }

    async function loadOrders(manual = false) {
      clearTimeout(timer)
      active?.abort()
      const controller = new AbortController()
      active = controller
      manualPending ||= manual
      let denied = false
      const timeout = setTimeout(() => controller.abort('timeout'), 10_000)
      try {
        const response = await fetch('/api/admin/orders', {
          cache: 'no-store',
          signal: controller.signal,
        })
        if (active !== controller) return
        controller.signal.throwIfAborted()
        if (response.status === 401 || response.status === 403) {
          denied = true
          actionRef.current?.abort('denied')
          setState({ status: 'denied' })
          setRefresh('idle')
          return
        }
        if (!response.ok) throw new Error('Siparişler yüklenemedi.')
        const orders: AdminOrder[] = await response.json()
        if (active !== controller) return
        controller.signal.throwIfAborted()
        setState({ status: 'ready', orders })
        if (manualPending) setRefresh('success')
        else setRefresh((status) => (status === 'error' ? 'idle' : status))
      } catch {
        if (active !== controller) return
        setState((previous) => ({
          status: 'error',
          orders: 'orders' in previous ? previous.orders : [],
        }))
        if (manualPending) setRefresh('error')
      } finally {
        clearTimeout(timeout)
        if (active === controller) {
          active = null
          manualPending = false
          if (!denied) timer = setTimeout(() => void loadOrders(), 15_000)
        }
      }
    }

    listRef.current = { load: loadOrders, stop }
    void loadOrders()
    return () => {
      stop()
      listRef.current = null
    }
  }, [])

  function refreshOrders() {
    if (!listRef.current || refresh === 'loading') return
    setRefresh('loading')
    void listRef.current.load(true)
  }

  async function updateOrder(order: AdminOrder, action: OrderAction) {
    if (actionRef.current) return
    if (
      action === 'reconcile' &&
      !window.confirm(
        'Ödeme kontrol edilecek. Güvenliyse sipariş kapanır ve ayrılan stok geri gelir. Devam edilsin mi?',
      )
    )
      return

    const controller = new AbortController()
    actionRef.current = controller
    setPending({ orderId: order.id, action })
    setFeedback(null)
    const timeout = window.setTimeout(() => controller.abort('timeout'), 25_000)
    try {
      const response = await fetch(
        '/api/admin/orders/' + order.id + '/' + action,
        {
          method: 'POST',
          cache: 'no-store',
          credentials: 'same-origin',
          signal: controller.signal,
          headers: { 'Content-Type': 'application/json' },
          body: '{}',
        },
      )
      controller.signal.throwIfAborted()
      if (response.status === 401 || response.status === 403) {
        listRef.current?.stop()
        setState({ status: 'denied' })
        setRefresh('idle')
        return
      }
      if (!response.ok) {
        const body = (await response.json().catch(() => ({}))) as {
          message?: unknown
        }
        controller.signal.throwIfAborted()
        setFeedback({
          orderId: order.id,
          message:
            typeof body.message === 'string'
              ? body.message
              : 'Sipariş işlemi tamamlanamadı.',
          error: true,
        })
        return
      }

      const updated: Order = await response.json()
      controller.signal.throwIfAborted()
      // The next list request aborts any poll that started before this update.
      void listRef.current?.load()
      setState((previous) => {
        if (!('orders' in previous)) return previous
        return {
          ...previous,
          orders: previous.orders.map((entry) =>
            entry.id === updated.id
              ? {
                  ...entry,
                  ...updated,
                  sandboxPaymentId:
                    updated.refund?.status === 'REQUESTED'
                      ? entry.sandboxPaymentId
                      : undefined,
                }
              : entry,
          ),
        }
      })
      const messages: Partial<Record<Order['status'], string>> = {
        REFUNDED: 'Tam iade doğrulandı. Ürünler stoğa geri alındı.',
        CANCELLED: 'Sipariş kapatıldı. Ürünler stoğa geri alındı.',
        PAYMENT_FAILED: 'Ödeme başarısız. Ürünler stoğa geri alındı.',
        PAID: 'Ödeme doğrulandı. Sipariş güncellendi.',
      }
      setFeedback({
        orderId: order.id,
        message: messages[updated.status] ?? orderStatusLabel(updated.status),
        error: false,
      })
    } catch {
      if (
        controller.signal.reason !== 'unmount' &&
        controller.signal.reason !== 'denied'
      ) {
        setFeedback({
          orderId: order.id,
          message:
            'İşlem sonucu alınamadı. Siparişleri yenileyip bu siparişi tekrar kontrol et.',
          error: true,
        })
      }
    } finally {
      window.clearTimeout(timeout)
      if (actionRef.current === controller) actionRef.current = null
      if (controller.signal.reason !== 'unmount') setPending(null)
    }
  }

  const orders = 'orders' in state ? state.orders : []
  return (
    <section
      className="admin-section"
      id="admin-orders"
      aria-labelledby="admin-orders-title"
    >
      <div className="admin-section-heading">
        <div>
          <h2 id="admin-orders-title">Siparişler</h2>
          <p className="admin-section-note">
            Son 50 sipariş ve otomatik demo teslimat durumu.
          </p>
        </div>
        {state.status !== 'denied' && (
          <button
            className="search-clear"
            type="button"
            disabled={refresh === 'loading'}
            onClick={refreshOrders}
          >
            {refresh === 'loading' ? 'Yenileniyor…' : 'Siparişleri yenile'}
          </button>
        )}
      </div>
      {refresh === 'loading' && (
        <p role="status">Sipariş listesi yenileniyor…</p>
      )}
      {refresh === 'success' && state.status === 'ready' && (
        <p role="status">Sipariş listesi yenilendi.</p>
      )}
      {state.status === 'loading' && refresh !== 'loading' && (
        <p role="status">Siparişler yükleniyor…</p>
      )}
      {state.status === 'error' && (
        <p className="account-error" role="alert">
          {orders.length > 0
            ? 'Siparişler yenilenemedi. Son alınan liste gösteriliyor.'
            : 'Siparişler yüklenemedi. Siparişleri yenile düğmesiyle tekrar dene.'}
        </p>
      )}
      {state.status === 'denied' && (
        <p role="alert">
          Siparişleri görmek için yönetici hesabıyla giriş yap.
        </p>
      )}
      {state.status === 'ready' && orders.length === 0 && (
        <p>Henüz sipariş yok.</p>
      )}
      {orders.length > 0 && (
        <div className="checkout-order-list">
          {orders.map((order) => {
            const address = order.deliveryAddress
            const activeAction =
              pending?.orderId === order.id ? pending.action : null
            const refundRequested = order.refund?.status === 'REQUESTED'
            const sandboxRefund = order.payment?.method === 'IYZICO_SANDBOX'
            return (
              <details className="checkout-order" key={order.id}>
                <summary>
                  <span>
                    <strong>
                      {order.customer.name} · {orderStatusLabel(order.status)}
                    </strong>
                    {order.delivery && (
                      <small>
                        Demo teslimat ·{' '}
                        {demoDeliveryLabel(order.delivery.status)}
                      </small>
                    )}
                    {refundRequested && <small>İade talebi bekliyor</small>}
                    {order.refund?.status === 'REFUNDED' && (
                      <small>İade doğrulandı</small>
                    )}
                    <small>
                      {dateFormat.format(new Date(order.createdAt))}
                    </small>
                  </span>
                  <strong>
                    {formatCents(priceInCents(order.totalAmount))}
                  </strong>
                </summary>
                <p>
                  Sipariş numarası <code>{order.id}</code>
                </p>
                <ul>
                  {order.items.map((item) => (
                    <li key={item.slug}>
                      {item.quantity} × {item.name}
                    </li>
                  ))}
                </ul>
                <p>
                  <strong>Teslimat adresi</strong>
                  <br />
                  {address.recipientName}
                  <br />
                  {address.neighborhood}, {address.addressLine}
                  <br />
                  {address.district} / {address.city}
                </p>
                {order.delivery && (
                  <DemoDeliveryProgress delivery={order.delivery} />
                )}
                {order.status === 'PENDING_PAYMENT' && (
                  <button
                    type="button"
                    className="search-clear"
                    disabled={pending !== null}
                    onClick={() => void updateOrder(order, 'reconcile')}
                  >
                    {activeAction === 'reconcile'
                      ? 'Ödeme kontrol ediliyor…'
                      : 'Kontrol et ve güvenliyse kapat'}
                  </button>
                )}
                {refundRequested && (
                  <div>
                    <p>
                      <strong>İade talebi bekliyor</strong>
                    </p>
                    {sandboxRefund && order.sandboxPaymentId && (
                      <ol>
                        <li>
                          iyzico Sandbox mağaza panelinde{' '}
                          <code>{order.sandboxPaymentId}</code> numaralı
                          ödemenin tam iadesini yap.
                        </li>
                        <li>
                          İade tamamlanınca Sepetim’de aşağıdaki düğmeyle sonucu
                          doğrula ve ürünleri stoğa geri al.
                        </li>
                      </ol>
                    )}
                    {sandboxRefund && !order.sandboxPaymentId && (
                      <p className="account-error">
                        Sandbox ödeme numarası bulunamadı. Siparişleri yenileyip
                        tekrar kontrol et.
                      </p>
                    )}
                    <button
                      type="button"
                      className="search-clear"
                      disabled={
                        pending !== null ||
                        (sandboxRefund && !order.sandboxPaymentId)
                      }
                      onClick={() => void updateOrder(order, 'refund/verify')}
                    >
                      {activeAction === 'refund/verify'
                        ? 'İade doğrulanıyor…'
                        : 'İadeyi doğrula ve stoğa al'}
                    </button>
                  </div>
                )}
                {feedback?.orderId === order.id && (
                  <p
                    className={
                      feedback.error ? 'account-error' : 'admin-positive'
                    }
                    role={feedback.error ? 'alert' : 'status'}
                  >
                    {feedback.message}
                  </p>
                )}
                {order.refund?.completedAt && (
                  <p>
                    İade tarihi{' '}
                    {dateFormat.format(new Date(order.refund.completedAt))}
                  </p>
                )}
              </details>
            )
          })}
        </div>
      )}
    </section>
  )
}
