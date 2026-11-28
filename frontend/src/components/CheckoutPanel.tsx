import { useEffect, useImperativeHandle, useRef, useState } from 'react'
import type { Ref } from 'react'
import { formatCents, priceInCents } from '../cart.ts'
import type { CartItem } from '../cart.ts'
import {
  demoDeliveryLabel,
  isTerminalOrder,
  orderPayload,
  orderStatusLabel,
  pendingOrderStorageKey,
  pendingIyzicoStorageKey,
  restorePendingOrder,
  restorePendingIyzico,
  safeIyzicoUrl,
} from '../orders.ts'
import type {
  AddressSelection,
  Order,
  OrderAttempt,
  OrderItemInput,
  IyzicoAttempt,
  IyzicoCheckout,
  IyzicoConfig,
} from '../orders.ts'
import DemoDeliveryProgress from './DemoDeliveryProgress.tsx'
import './CheckoutPanel.css'

export type CheckoutControls = { openFromCart: () => void }
type Props = {
  userId: number
  initialAttempt: OrderAttempt | null
  restoreError: string
  initialPaymentAttempt: IyzicoAttempt | null
  paymentRestoreError: string
  returnOrderId: string | null
  items: CartItem[]
  cartReady: boolean
  cartVersion: string | null
  selection: AddressSelection
  dialogOpen: boolean
  onDialogOpenChange: (open: boolean) => void
  controlRef: Ref<CheckoutControls>
  onLockChange: (locked: boolean) => void
  onPlaced: (order: Order, snapshot: OrderItemInput[]) => void
  onRejected: () => void
  onPaymentResolved: (order: Order) => void
}
type Phase =
  'idle' | 'ready' | 'submitting' | 'uncertain' | 'denied' | 'blocked'
type HistoryState =
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'denied' }
  | { status: 'ready'; orders: Order[] }
type ConfigState =
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'denied' }
  | { status: 'ready'; config: IyzicoConfig }
type CheckoutMode = 'INITIALIZE' | 'VERIFY' | 'READ'
type OrderAction = 'cancel' | 'refund'

async function requestMessage(response: Response): Promise<string> {
  try {
    const data: unknown = await response.json()
    if (typeof data === 'object' && data !== null && 'message' in data) {
      if (typeof data.message === 'string') return data.message
      if (
        Array.isArray(data.message) &&
        data.message.every((item) => typeof item === 'string')
      )
        return data.message.join(' ')
    }
  } catch {
    /* Genel hata metni kullanılır. */
  }
  return 'İşlem tamamlanamadı. Bilgileri kontrol edip tekrar dene.'
}
function orderDate(value: string): string {
  return new Intl.DateTimeFormat('tr-TR', {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date(value))
}
function OrderSummary({ order }: { order: Order }) {
  return (
    <div className="payment-order-summary">
      <p className="checkout-order-id">Sipariş: {order.id}</p>
      <div className="checkout-address">
        <span>Teslimat adresi</span>
        <strong>{order.deliveryAddress.title}</strong>
        <p>{order.deliveryAddress.recipientName}</p>
        <p>
          {order.deliveryAddress.neighborhood},{' '}
          {order.deliveryAddress.addressLine}
        </p>
        <p>
          {order.deliveryAddress.district} / {order.deliveryAddress.city}
        </p>
      </div>
      <ul className="payment-items">
        {order.items.map((item, index) => (
          <li key={`${order.id}:${index}`}>
            <span>
              {item.quantity} × {item.name}
              <small>
                Birim fiyat:{' '}
                <span className="price-amount">
                  {formatCents(priceInCents(item.unitPrice))}
                </span>
              </small>
            </span>
            <strong>{formatCents(priceInCents(item.lineTotal))}</strong>
          </li>
        ))}
      </ul>
      <div className="payment-total">
        <span>
          {order.status === 'PAID'
            ? 'Ödenen toplam'
            : order.status === 'PENDING_PAYMENT'
              ? 'Ödenecek toplam'
              : 'Sipariş toplamı'}
        </span>
        <strong>{formatCents(priceInCents(order.totalAmount))}</strong>
      </div>
      <p className="checkout-note">
        Bu tutar sunucuda hesaplanmış sipariş tutarıdır.
      </p>
    </div>
  )
}

function PaymentReceipt({ order }: { order: Order }) {
  if (order.status === 'REFUNDED') {
    return (
      <div className="payment-receipt approved" role="status">
        <h3>Tam iade tamamlandı</h3>
        {order.refund?.completedAt && (
          <p>İade tarihi {orderDate(order.refund.completedAt)}</p>
        )}
      </div>
    )
  }
  const provider =
    order.payment?.method === 'IYZICO_SANDBOX'
      ? 'iyzico sandbox test ödemesi'
      : 'Önceki simülasyon ödemesi'
  return (
    <div
      className={`payment-receipt ${order.status === 'PAID' ? 'approved' : 'declined'}`}
      role="status"
    >
      <h3>
        {order.status === 'PAID'
          ? 'Test ödemesi başarılı'
          : order.status === 'PAYMENT_FAILED'
            ? 'Test ödemesi başarısız'
            : 'Sipariş iptal edilmiş'}
      </h3>
      <p>
        {order.status === 'PAID'
          ? `${provider} doğrulandı. Gerçek ücret alınmadı.`
          : order.status === 'PAYMENT_FAILED'
            ? `${provider} başarısız olarak doğrulandı ve stok iade edildi. Yeni sipariş oluşturabilirsin. Gerçek ücret alınmadı.`
            : 'Bu sipariş için yeni ödeme gönderilemez.'}
      </p>
      {order.payment && (
        <p>
          Ödeme kaydı:{' '}
          <span className="checkout-order-id">{order.payment.id}</span>
          <br />
          {orderDate(order.payment.processedAt)} ·{' '}
          {order.payment.method === 'IYZICO_SANDBOX'
            ? 'iyzico sandbox'
            : 'Simülasyon'}
        </p>
      )}
    </div>
  )
}

function CheckoutPanel({
  userId,
  initialAttempt,
  restoreError,
  initialPaymentAttempt,
  paymentRestoreError,
  returnOrderId,
  items,
  cartReady,
  cartVersion,
  selection,
  dialogOpen,
  onDialogOpenChange,
  controlRef,
  onLockChange,
  onPlaced,
  onRejected,
  onPaymentResolved,
}: Props) {
  const [orderPhase, setOrderPhase] = useState<Phase>(
    restoreError ? 'blocked' : initialAttempt ? 'uncertain' : 'idle',
  )
  const [orderError, setOrderError] = useState(
    restoreError ||
      (initialAttempt
        ? 'Önceki sipariş isteğinin sonucu doğrulanmadı. Aynı isteği yeniden göndererek kontrol et.'
        : ''),
  )
  const [pendingOrder, setPendingOrder] = useState<OrderAttempt | null>(
    initialAttempt,
  )
  const [paymentPhase, setPaymentPhase] = useState<Phase>(
    paymentRestoreError
      ? 'blocked'
      : initialPaymentAttempt || returnOrderId
        ? 'submitting'
        : 'idle',
  )
  const [paymentError, setPaymentError] = useState(paymentRestoreError)
  const [pendingPayment, setPendingPayment] = useState<IyzicoAttempt | null>(
    initialPaymentAttempt,
  )
  const [resumeOrderId, setResumeOrderId] = useState<string | null>(
    initialPaymentAttempt?.orderId ?? returnOrderId,
  )
  const [checkout, setCheckout] = useState<IyzicoCheckout | null>(null)
  const [observedAt, setObservedAt] = useState(() => Date.now())
  const [allowInitRetry, setAllowInitRetry] = useState(false)
  const [activeOrder, setActiveOrder] = useState<Order | null>(null)
  const [lastCreatedOrder, setLastCreatedOrder] = useState<Order | null>(null)
  const [history, setHistory] = useState<HistoryState>({ status: 'loading' })
  const [historyRetry, setHistoryRetry] = useState(0)
  const [config, setConfig] = useState<ConfigState>({ status: 'loading' })
  const [configRetry, setConfigRetry] = useState(0)
  const dialogRef = useRef<HTMLDialogElement>(null)
  const orderAttemptRef = useRef<OrderAttempt | null>(initialAttempt)
  const paymentAttemptRef = useRef<IyzicoAttempt | null>(initialPaymentAttempt)
  const orderBlockedRef = useRef(Boolean(restoreError))
  const paymentBlockedRef = useRef(Boolean(paymentRestoreError))
  const paymentAmbiguousRef = useRef(
    Boolean(initialPaymentAttempt || returnOrderId),
  )
  const requestRef = useRef<AbortController | null>(null)
  const [orderActionBusy, setOrderActionBusy] = useState(false)
  const [actionFeedback, setActionFeedback] = useState<{
    orderId: string
    message: string
    error: boolean
  } | null>(null)
  const busy =
    orderPhase === 'submitting' ||
    paymentPhase === 'submitting' ||
    orderActionBusy
  const providerConfigured =
    config.status === 'ready' && config.config.configured

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    if (dialogOpen && !dialog.open) dialog.showModal()
    if (!dialogOpen && dialog.open) dialog.close()
    return () => dialog.close()
  }, [dialogOpen])

  useEffect(() => {
    const controller = new AbortController()
    void fetch('/api/payments/config', {
      credentials: 'same-origin',
      cache: 'no-store',
      signal: controller.signal,
    })
      .then(async (response) => {
        if (controller.signal.aborted) return
        if (response.status === 401 || response.status === 403) {
          setConfig({ status: 'denied' })
          return
        }
        if (!response.ok) throw new Error('Ödeme hizmeti kontrol edilemedi.')
        const value: IyzicoConfig = await response.json()
        if (!controller.signal.aborted)
          setConfig({ status: 'ready', config: value })
      })
      .catch(() => {
        if (!controller.signal.aborted) setConfig({ status: 'error' })
      })
    return () => controller.abort()
  }, [configRetry])

  useEffect(() => {
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined

    async function loadHistory(background: boolean) {
      try {
        const response = await fetch('/api/orders', {
          credentials: 'same-origin',
          cache: 'no-store',
          signal: controller.signal,
        })
        if (controller.signal.aborted) return
        if (response.status === 401 || response.status === 403) {
          setHistory({ status: 'denied' })
          return
        }
        if (!response.ok) throw new Error('Siparişler yüklenemedi.')
        const orders: Order[] = await response.json()
        if (!controller.signal.aborted) setHistory({ status: 'ready', orders })
      } catch {
        if (!controller.signal.aborted && !background) {
          setHistory({ status: 'error' })
        }
      }
      if (!controller.signal.aborted) {
        timer = setTimeout(() => void loadHistory(true), 15_000)
      }
    }

    void loadHistory(false)
    return () => {
      controller.abort()
      clearTimeout(timer)
    }
  }, [historyRetry])

  // Dönüş URL'si yalnızca sipariş kimliği taşır; sonucu her zaman sahibine ait API'den doğrularız.
  useEffect(() => {
    const target = initialPaymentAttempt?.orderId ?? returnOrderId
    if (!target || paymentRestoreError) return
    const controller = new AbortController()
    requestRef.current = controller
    const timeout = window.setTimeout(() => controller.abort('timeout'), 25_000)
    void fetch(`/api/orders/${target}/iyzico-checkout/verify`, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
      signal: controller.signal,
    })
      .then(async (response) => {
        if (controller.signal.aborted) return
        if (response.status === 401 || response.status === 403) {
          setPaymentPhase('denied')
          setHistory({ status: 'denied' })
          return
        }
        if (response.status === 404 && !paymentAttemptRef.current) {
          const detail = await fetch(`/api/orders/${target}`, {
            credentials: 'same-origin',
            cache: 'no-store',
            signal: controller.signal,
          })
          if (controller.signal.aborted) return
          if (detail.status === 401 || detail.status === 403) {
            setPaymentPhase('denied')
            setHistory({ status: 'denied' })
            return
          }
          if (detail.status === 404) {
            // URL kimliği güvenilir bir işlem kaydı değildir; yalnızca bu ipucunun kilidini kaldır.
            paymentAmbiguousRef.current = false
            setActiveOrder(null)
            setCheckout(null)
            setResumeOrderId(null)
            setPaymentPhase('idle')
            setPaymentError(
              'Ödeme dönüşündeki sipariş bu hesapta bulunamadı. Siparişlerim bölümünden kendi siparişlerini kontrol edebilirsin.',
            )
            onLockChange(
              Boolean(
                orderAttemptRef.current ||
                orderBlockedRef.current ||
                paymentBlockedRef.current,
              ),
            )
            return
          }
          if (!detail.ok) throw new Error('Sipariş doğrulanamadı.')
          const order: Order = await detail.json()
          if (controller.signal.aborted) return
          paymentAmbiguousRef.current = false
          setActiveOrder(order)
          setCheckout(null)
          setResumeOrderId(order.id)
          setPaymentPhase('idle')
          setPaymentError('')
          onLockChange(
            Boolean(
              orderAttemptRef.current ||
              orderBlockedRef.current ||
              paymentBlockedRef.current,
            ),
          )
          if (isTerminalOrder(order)) {
            onPaymentResolved(order)
            setHistoryRetry((count) => count + 1)
          }
          return
        }
        if (!response.ok)
          throw new Error('Test ödeme sonucu henüz doğrulanamadı.')
        const view: IyzicoCheckout = await response.json()
        if (controller.signal.aborted) return
        setObservedAt(Date.now())
        setCheckout(view)
        setActiveOrder(view.order)
        setResumeOrderId(view.orderId)
        if (isTerminalOrder(view.order)) {
          try {
            localStorage.removeItem(pendingIyzicoStorageKey(userId))
            paymentAttemptRef.current = null
            paymentBlockedRef.current = false
            paymentAmbiguousRef.current = false
            setPendingPayment(null)
            setPaymentPhase('idle')
            setPaymentError('')
            onLockChange(
              Boolean(orderAttemptRef.current || orderBlockedRef.current),
            )
          } catch {
            paymentBlockedRef.current = true
            setPaymentPhase('blocked')
            setPaymentError(
              'Test ödeme sonucu alındı fakat tarayıcı işlem kaydı temizlenemedi. İşlem kaydını yeniden oku.',
            )
          }
          onPaymentResolved(view.order)
          setHistoryRetry((count) => count + 1)
        } else if (
          view.status === 'READY' &&
          safeIyzicoUrl(view.paymentPageUrl)
        ) {
          paymentAmbiguousRef.current = false
          setPaymentPhase('ready')
          setPaymentError('')
          onLockChange(
            Boolean(
              orderAttemptRef.current ||
              orderBlockedRef.current ||
              paymentBlockedRef.current,
            ),
          )
        } else {
          paymentAmbiguousRef.current = true
          setPaymentPhase('uncertain')
          setPaymentError(
            view.message ||
              'Test ödeme oturumunun sonucu henüz doğrulanmadı. Yeni oturum başlatmadan sonucu kontrol et.',
          )
        }
      })
      .catch(() => {
        if (controller.signal.reason === 'unmount') return
        setPaymentPhase('uncertain')
        setPaymentError(
          'Test ödeme sonucu henüz doğrulanamadı. Sipariş ödeme bekliyor; yeni oturum oluşturmadan sonucu tekrar kontrol et.',
        )
      })
      .finally(() => {
        window.clearTimeout(timeout)
        if (requestRef.current === controller) requestRef.current = null
      })
    return () => {
      controller.abort('unmount')
      window.clearTimeout(timeout)
    }
  }, [
    initialPaymentAttempt,
    returnOrderId,
    paymentRestoreError,
    userId,
    onLockChange,
    onPaymentResolved,
  ])

  useEffect(() => () => requestRef.current?.abort('unmount'), [])

  function refreshHistory() {
    setHistory({ status: 'loading' })
    setHistoryRetry((count) => count + 1)
  }
  function refreshConfig() {
    setConfig({ status: 'loading' })
    setConfigRetry((count) => count + 1)
  }
  function syncLock() {
    onLockChange(
      Boolean(
        orderAttemptRef.current ||
        orderBlockedRef.current ||
        paymentBlockedRef.current ||
        paymentAmbiguousRef.current,
      ),
    )
  }
  function clearOrderAttempt(): boolean {
    try {
      localStorage.removeItem(pendingOrderStorageKey(userId))
    } catch {
      orderBlockedRef.current = true
      setOrderError(
        'Sipariş sonucu alındı fakat tarayıcı işlem kaydı temizlenemedi. İşlem kaydını yeniden okumayı dene.',
      )
      setOrderPhase('blocked')
      onLockChange(true)
      return false
    }
    orderAttemptRef.current = null
    orderBlockedRef.current = false
    setPendingOrder(null)
    syncLock()
    return true
  }
  function clearPaymentAttempt(): boolean {
    try {
      localStorage.removeItem(pendingIyzicoStorageKey(userId))
    } catch {
      paymentBlockedRef.current = true
      setPaymentError(
        'Test ödeme sonucu alındı fakat tarayıcı işlem kaydı temizlenemedi. İşlem kaydını yeniden oku.',
      )
      setPaymentPhase('blocked')
      onLockChange(true)
      return false
    }
    paymentAttemptRef.current = null
    paymentBlockedRef.current = false
    paymentAmbiguousRef.current = false
    setPendingPayment(null)
    syncLock()
    return true
  }

  async function sendOrder(attempt: OrderAttempt) {
    if (requestRef.current) return
    const controller = new AbortController()
    requestRef.current = controller
    onLockChange(true)
    setOrderPhase('submitting')
    setOrderError('')
    const timeout = window.setTimeout(() => controller.abort('timeout'), 25_000)
    try {
      const response = await fetch('/api/orders', {
        method: 'POST',
        credentials: 'same-origin',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': attempt.key,
          'X-Sepetim-Account-Id': String(userId),
        },
        body: JSON.stringify(attempt.body),
        signal: controller.signal,
      })
      if (controller.signal.aborted) throw new Error('İstek tamamlanamadı.')
      if (response.status === 401 || response.status === 403) {
        setOrderPhase('denied')
        setHistory({ status: 'denied' })
        return
      }
      if (response.status >= 500 || response.status === 408)
        throw new Error('Sipariş sonucu belirsiz.')
      if (!response.ok) {
        const message = await requestMessage(response)
        if (controller.signal.aborted) throw new Error('İstek tamamlanamadı.')
        setOrderPhase('idle')
        setOrderError(message)
        clearOrderAttempt()
        onRejected()
        return
      }
      const order: Order = await response.json()
      if (controller.signal.aborted) throw new Error('İstek tamamlanamadı.')
      setActiveOrder(order)
      setLastCreatedOrder(order)
      onPlaced(order, attempt.body.items)
      setOrderPhase('idle')
      clearOrderAttempt()
      refreshHistory()
    } catch {
      if (controller.signal.reason === 'unmount') return
      setOrderPhase('uncertain')
      setOrderError(
        'Bağlantı kesildi veya sunucu yanıt vermedi. Sipariş hazırlanmış olabilir. Aynı isteği yeniden göndererek sonucu kontrol et.',
      )
    } finally {
      window.clearTimeout(timeout)
      if (requestRef.current === controller) requestRef.current = null
    }
  }

  function prepareOrder() {
    if (
      requestRef.current ||
      orderAttemptRef.current ||
      paymentAttemptRef.current ||
      orderPhase !== 'idle' ||
      paymentPhase !== 'idle' ||
      history.status === 'denied' ||
      !providerConfigured ||
      !cartReady ||
      selection.status !== 'ready' ||
      !selection.address
    )
      return
    try {
      const attempt = {
        key: crypto.randomUUID(),
        body: orderPayload(
          items,
          selection.address.id,
          cartVersion ?? undefined,
        ),
      }
      try {
        localStorage.setItem(
          pendingOrderStorageKey(userId),
          JSON.stringify(attempt),
        )
      } catch {
        setOrderError(
          'İşlem kaydı tarayıcıya kaydedilemedi. Sipariş gönderilmedi; tarayıcı depolama ayarlarını kontrol et.',
        )
        return
      }
      orderAttemptRef.current = attempt
      setPendingOrder(attempt)
      void sendOrder(attempt)
    } catch (failure) {
      setOrderError(
        failure instanceof Error
          ? failure.message
          : 'Sipariş bilgileri hazırlanamadı.',
      )
    }
  }

  function rereadOrderAttempt() {
    if (requestRef.current) return
    if (lastCreatedOrder) {
      setOrderPhase('idle')
      setOrderError('')
      clearOrderAttempt()
      return
    }
    const restored = restorePendingOrder(userId)
    orderBlockedRef.current = Boolean(restored.error)
    orderAttemptRef.current = restored.attempt
    setPendingOrder(restored.attempt)
    setOrderError(
      restored.error ||
        (restored.attempt
          ? 'Kaydedilmiş sipariş isteği bulundu; aynı isteği yeniden dene.'
          : ''),
    )
    setOrderPhase(
      restored.error ? 'blocked' : restored.attempt ? 'uncertain' : 'idle',
    )
    syncLock()
  }

  function finishCheckout(view: IyzicoCheckout) {
    setObservedAt(Date.now())
    setCheckout(view)
    setActiveOrder(view.order)
    setResumeOrderId(view.orderId)
    setAllowInitRetry(false)
    if (isTerminalOrder(view.order)) {
      setPaymentPhase('idle')
      setPaymentError('')
      clearPaymentAttempt()
      onPaymentResolved(view.order)
      refreshHistory()
    } else if (view.status === 'READY' && safeIyzicoUrl(view.paymentPageUrl)) {
      paymentAmbiguousRef.current = false
      setPaymentPhase('ready')
      setPaymentError('')
      syncLock()
    } else {
      paymentAmbiguousRef.current = true
      setPaymentPhase('uncertain')
      setPaymentError(
        view.message ||
          'Test ödeme oturumunun sonucu henüz doğrulanmadı. Yeni oturum başlatmadan sonucu kontrol et.',
      )
      syncLock()
    }
  }

  async function changeOrder(order: Order, action: OrderAction) {
    if (requestRef.current) return
    const question =
      action === 'cancel'
        ? 'Ödeme kontrol edilip güvenliyse sipariş iptal edilecek. Devam edilsin mi?'
        : 'Bu siparişin tamamı için iade talebi gönderilsin mi?'
    if (!window.confirm(question)) return

    const controller = new AbortController()
    requestRef.current = controller
    setOrderActionBusy(true)
    setActionFeedback(null)
    const timeout = window.setTimeout(() => controller.abort('timeout'), 25_000)
    try {
      const response = await fetch('/api/orders/' + order.id + '/' + action, {
        method: 'POST',
        credentials: 'same-origin',
        cache: 'no-store',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
        signal: controller.signal,
      })
      if (!response.ok) throw new Error(await requestMessage(response))
      const updated: Order = await response.json()
      if (controller.signal.aborted) return

      const checkoutOrderId =
        paymentAttemptRef.current?.orderId ?? resumeOrderId ?? activeOrder?.id
      if (action === 'cancel' && checkoutOrderId === updated.id) {
        finishCheckout({
          orderId: updated.id,
          status: 'COMPLETED',
          expiresAt: null,
          message: null,
          paymentPageUrl: null,
          order: updated,
        })
      } else {
        if (activeOrder?.id === updated.id) setActiveOrder(updated)
        if (action === 'cancel') onPaymentResolved(updated)
        refreshHistory()
      }
      setActionFeedback({
        orderId: updated.id,
        message:
          updated.refund?.status === 'REQUESTED'
            ? 'İade talebi alındı. Durumu Siparişlerim bölümünde takip edebilirsin.'
            : orderStatusLabel(updated.status),
        error: false,
      })
    } catch (error) {
      if (controller.signal.reason !== 'unmount')
        setActionFeedback({
          orderId: order.id,
          message:
            error instanceof Error && !controller.signal.aborted
              ? error.message
              : 'İşlemin sonucunu Siparişlerim bölümünden tekrar kontrol et.',
          error: true,
        })
    } finally {
      window.clearTimeout(timeout)
      if (requestRef.current === controller) requestRef.current = null
      if (controller.signal.reason !== 'unmount') setOrderActionBusy(false)
    }
  }

  function ensureCheckoutAttempt(orderId: string): IyzicoAttempt | null {
    const current = paymentAttemptRef.current
    if (current) return current.orderId === orderId ? current : null
    const attempt = { orderId, key: crypto.randomUUID() }
    try {
      localStorage.setItem(
        pendingIyzicoStorageKey(userId),
        JSON.stringify(attempt),
      )
    } catch {
      setPaymentError(
        'Güvenli ödeme işlem kaydı oluşturulamadı. Test ödeme sayfasına yönlendirme yapılmadı.',
      )
      return null
    }
    paymentAttemptRef.current = attempt
    setPendingPayment(attempt)
    setResumeOrderId(orderId)
    return attempt
  }

  function redirectToCheckout(view: IyzicoCheckout) {
    if (view.status !== 'READY' || isTerminalOrder(view.order)) return
    const url = safeIyzicoUrl(view.paymentPageUrl)
    if (!url) {
      setPaymentError(
        'Güvenli test ödeme adresi doğrulanamadı. Ödeme sonucunu kontrol et.',
      )
      return
    }
    if (view.expiresAt && Date.parse(view.expiresAt) <= Date.now()) {
      setObservedAt(Date.now())
      setPaymentError(
        'Bu test ödeme oturumunun süresi dolmuş olabilir. Ödeme sonucunu kontrol et; yeni oturum oluşturulmaz.',
      )
      return
    }
    if (!ensureCheckoutAttempt(view.orderId)) return
    try {
      window.location.assign(url)
    } catch {
      setPaymentError(
        'Test ödeme sayfası açılamadı. Aynı ödeme sayfasını yeniden açmayı dene.',
      )
    }
  }

  async function runCheckout(
    orderId: string,
    mode: CheckoutMode,
    navigate = false,
    attempt?: IyzicoAttempt,
  ) {
    if (
      requestRef.current ||
      orderAttemptRef.current ||
      orderBlockedRef.current
    )
      return
    if (mode === 'INITIALIZE' && (!attempt || !providerConfigured)) return
    const controller = new AbortController()
    requestRef.current = controller
    paymentAmbiguousRef.current = true
    setPaymentPhase('submitting')
    setPaymentError('')
    onLockChange(true)
    const timeout = window.setTimeout(() => controller.abort('timeout'), 25_000)
    try {
      const base = `/api/orders/${orderId}/iyzico-checkout`
      let response = await fetch(mode === 'VERIFY' ? `${base}/verify` : base, {
        method: mode === 'READ' ? 'GET' : 'POST',
        credentials: 'same-origin',
        cache: 'no-store',
        signal: controller.signal,
        ...(mode === 'READ'
          ? {}
          : {
              headers: {
                'Content-Type': 'application/json',
                ...(mode === 'INITIALIZE' && attempt
                  ? { 'Idempotency-Key': attempt.key }
                  : {}),
              },
              body: '{}',
            }),
      })
      if (controller.signal.aborted) throw new Error('İstek tamamlanamadı.')
      if (response.status === 409 && mode === 'INITIALIZE') {
        response = await fetch(base, {
          credentials: 'same-origin',
          cache: 'no-store',
          signal: controller.signal,
        })
      }
      if (controller.signal.aborted) throw new Error('İstek tamamlanamadı.')
      if (response.status === 401 || response.status === 403) {
        setPaymentPhase('denied')
        setHistory({ status: 'denied' })
        return
      }
      if (response.status === 404) {
        const detail = await fetch(`/api/orders/${orderId}`, {
          credentials: 'same-origin',
          cache: 'no-store',
          signal: controller.signal,
        })
        if (controller.signal.aborted) throw new Error('İstek tamamlanamadı.')
        if (detail.status === 401 || detail.status === 403) {
          setPaymentPhase('denied')
          setHistory({ status: 'denied' })
          return
        }
        if (detail.status === 404 && !paymentAttemptRef.current) {
          paymentAmbiguousRef.current = false
          setActiveOrder(null)
          setCheckout(null)
          setResumeOrderId(null)
          setAllowInitRetry(false)
          setPaymentPhase('idle')
          setPaymentError(
            'Ödeme dönüşündeki sipariş bu hesapta bulunamadı. Siparişlerim bölümünden kendi siparişlerini kontrol edebilirsin.',
          )
          syncLock()
          return
        }
        if (!detail.ok)
          throw new Error('Bu siparişin ödeme oturumu bulunamadı.')
        const order: Order = await detail.json()
        if (controller.signal.aborted) throw new Error('İstek tamamlanamadı.')
        setActiveOrder(order)
        setCheckout(null)
        setResumeOrderId(orderId)
        if (isTerminalOrder(order)) {
          finishCheckout({
            orderId,
            status: 'COMPLETED',
            paymentPageUrl: null,
            expiresAt: null,
            order,
          })
        } else if (paymentAttemptRef.current) {
          setAllowInitRetry(true)
          setPaymentPhase('uncertain')
          setPaymentError(
            'Kaydedilmiş test ödeme oturumu bulunamadı. Aynı işlem anahtarıyla ilk isteği yeniden gönderebilirsin.',
          )
        } else {
          paymentAmbiguousRef.current = false
          setPaymentPhase('idle')
          setPaymentError('')
          syncLock()
        }
        return
      }
      if (response.status === 503) {
        setConfig({
          status: 'ready',
          config: {
            provider: 'IYZICO_SANDBOX',
            configured: false,
            message: '',
          },
        })
      }
      if (!response.ok)
        throw new Error('Test ödeme sonucu henüz doğrulanamadı.')
      const view: IyzicoCheckout = await response.json()
      if (controller.signal.aborted) throw new Error('İstek tamamlanamadı.')
      finishCheckout(view)
      if (navigate && view.status === 'READY' && !isTerminalOrder(view.order))
        redirectToCheckout(view)
    } catch {
      if (controller.signal.reason === 'unmount') return
      setPaymentPhase('uncertain')
      setPaymentError(
        'Test ödeme sonucu henüz doğrulanamadı. Sipariş ödeme bekliyor; yeni oturum oluşturmadan sonucu tekrar kontrol et.',
      )
    } finally {
      window.clearTimeout(timeout)
      if (requestRef.current === controller) requestRef.current = null
    }
  }

  function startCheckout(order: Order) {
    if (
      requestRef.current ||
      orderAttemptRef.current ||
      orderPhase !== 'idle' ||
      isTerminalOrder(order)
    )
      return
    if (checkout?.orderId === order.id && checkout.status === 'READY') {
      redirectToCheckout(checkout)
      return
    }
    const saved = paymentAttemptRef.current
    if (saved) {
      if (saved.orderId === order.id) void runCheckout(order.id, 'VERIFY')
      return
    }
    if (!providerConfigured || paymentPhase !== 'idle') return
    const attempt = ensureCheckoutAttempt(order.id)
    if (attempt) void runCheckout(order.id, 'INITIALIZE', true, attempt)
  }

  function verifyCheckout() {
    const orderId =
      paymentAttemptRef.current?.orderId ?? resumeOrderId ?? activeOrder?.id
    if (orderId && !requestRef.current) void runCheckout(orderId, 'VERIFY')
  }
  function retryInitialize() {
    const attempt = paymentAttemptRef.current
    if (attempt && allowInitRetry && providerConfigured && !requestRef.current)
      void runCheckout(attempt.orderId, 'INITIALIZE', true, attempt)
  }
  function rereadPaymentAttempt() {
    if (requestRef.current) return
    if (activeOrder && isTerminalOrder(activeOrder)) {
      setPaymentPhase('idle')
      setPaymentError('')
      clearPaymentAttempt()
      return
    }
    const restored = restorePendingIyzico(userId)
    paymentBlockedRef.current = Boolean(restored.error)
    paymentAttemptRef.current = restored.attempt
    paymentAmbiguousRef.current = Boolean(restored.attempt)
    setPendingPayment(restored.attempt)
    setResumeOrderId(restored.attempt?.orderId ?? returnOrderId)
    setPaymentError(
      restored.error ||
        (restored.attempt
          ? 'Kaydedilmiş test ödeme oturumu bulundu. Sonucu kontrol et.'
          : ''),
    )
    setPaymentPhase(
      restored.error ? 'blocked' : restored.attempt ? 'uncertain' : 'idle',
    )
    syncLock()
  }

  function openExisting(order: Order) {
    if (
      requestRef.current ||
      orderAttemptRef.current ||
      orderBlockedRef.current ||
      paymentBlockedRef.current ||
      (paymentAttemptRef.current &&
        paymentAttemptRef.current.orderId !== order.id)
    )
      return
    setActiveOrder(order)
    setResumeOrderId(order.id)
    setCheckout(null)
    setPaymentError('')
    onDialogOpenChange(true)
    if (isTerminalOrder(order)) return
    void runCheckout(order.id, 'READ')
  }

  useImperativeHandle(controlRef, () => ({
    openFromCart() {
      onDialogOpenChange(true)
      if (
        requestRef.current ||
        orderAttemptRef.current ||
        paymentAttemptRef.current ||
        orderBlockedRef.current ||
        paymentBlockedRef.current ||
        paymentAmbiguousRef.current ||
        orderPhase !== 'idle' ||
        paymentPhase !== 'idle'
      )
        return
      setActiveOrder(null)
      setCheckout(null)
      setResumeOrderId(null)
      setPaymentError('')
      setOrderError('')
      if (providerConfigured) prepareOrder()
    },
  }))

  const displayedOrder =
    activeOrder ??
    (pendingPayment && history.status === 'ready'
      ? (history.orders.find((order) => order.id === pendingPayment.orderId) ??
        null)
      : null)
  const hasUnresolved =
    orderPhase !== 'idle' ||
    (paymentPhase !== 'idle' && paymentPhase !== 'ready')
  const canPrepare =
    providerConfigured &&
    cartReady &&
    items.length > 0 &&
    selection.status === 'ready' &&
    selection.address !== null &&
    history.status !== 'denied' &&
    !hasUnresolved &&
    !pendingPayment
  const canInitialize =
    providerConfigured &&
    displayedOrder !== null &&
    !isTerminalOrder(displayedOrder) &&
    !hasUnresolved &&
    history.status !== 'denied'
  const readyUrl =
    checkout?.status === 'READY' ? safeIyzicoUrl(checkout.paymentPageUrl) : null
  const expired = Boolean(
    checkout?.expiresAt && Date.parse(checkout.expiresAt) <= observedAt,
  )
  function closeDialog() {
    if (!busy) onDialogOpenChange(false)
  }

  return (
    <>
      <section
        className="checkout-panel"
        aria-labelledby="customer-orders-title"
      >
        <div className="checkout-heading">
          <div>
            <p className="checkout-eyebrow">SİPARİŞ GEÇMİŞİN</p>
            <h2 id="customer-orders-title">Siparişlerim</h2>
          </div>
          <button
            type="button"
            className="search-clear"
            disabled={busy || history.status === 'loading'}
            onClick={refreshHistory}
          >
            Siparişleri yenile
          </button>
        </div>
        {actionFeedback && (
          <p
            className={actionFeedback.error ? 'account-error' : 'checkout-note'}
            role={actionFeedback.error ? 'alert' : 'status'}
          >
            {actionFeedback.message}
          </p>
        )}
        {(pendingOrder ||
          pendingPayment ||
          orderPhase === 'blocked' ||
          paymentPhase === 'blocked' ||
          (resumeOrderId && hasUnresolved)) && (
          <div className="checkout-uncertain">
            <p>
              Tamamlanmamış bir işlem kaydın var. Yeni ödeme oturumu
              oluşturmadan sonucunu kontrol et.
            </p>
            <button
              type="button"
              className="detail-button"
              disabled={busy}
              onClick={() => onDialogOpenChange(true)}
            >
              Bekleyen işlemi aç
            </button>
          </div>
        )}
        {history.status === 'loading' && (
          <p className="checkout-note" role="status">
            Siparişlerin yükleniyor…
          </p>
        )}
        {history.status === 'error' && (
          <div role="alert">
            <p className="checkout-note">Sipariş geçmişi yüklenemedi.</p>
            <button
              type="button"
              className="search-clear"
              onClick={refreshHistory}
            >
              Siparişleri yeniden yükle
            </button>
          </div>
        )}
        {history.status === 'denied' && (
          <p className="account-error" role="alert">
            Siparişlerini görmek için müşteri hesabınla tekrar giriş yap.
          </p>
        )}
        {history.status === 'ready' && history.orders.length > 10 && (
          <p className="checkout-note">Son 10 siparişin gösteriliyor.</p>
        )}
        {history.status === 'ready' &&
          (history.orders.length === 0 ? (
            <p className="checkout-note">
              Henüz siparişin bulunmuyor. Sepet toplamının altındaki “Ödemeye
              geç” düğmesiyle başlayabilirsin.
            </p>
          ) : (
            <div className="checkout-order-list">
              {history.orders.slice(0, 10).map((order) => (
                <details className="checkout-order" key={order.id}>
                  <summary>
                    <span>
                      <strong>{orderStatusLabel(order.status)}</strong>
                      {order.delivery && (
                        <small>
                          Demo teslimat ·{' '}
                          {demoDeliveryLabel(order.delivery.status)}
                        </small>
                      )}
                      {order.refund?.status === 'REQUESTED' && (
                        <small>İade talebi alındı</small>
                      )}
                      <small>{orderDate(order.createdAt)}</small>
                    </span>
                    <strong>
                      {formatCents(priceInCents(order.totalAmount))}
                    </strong>
                  </summary>
                  <OrderSummary order={order} />
                  {order.delivery && (
                    <DemoDeliveryProgress delivery={order.delivery} />
                  )}
                  {order.status === 'PENDING_PAYMENT' ? (
                    <>
                      <button
                        type="button"
                        className="detail-button"
                        disabled={
                          busy ||
                          Boolean(pendingOrder) ||
                          orderPhase === 'blocked' ||
                          paymentPhase === 'blocked' ||
                          Boolean(
                            pendingPayment &&
                            pendingPayment.orderId !== order.id,
                          )
                        }
                        onClick={() => openExisting(order)}
                      >
                        Ödemeye devam et
                      </button>
                      <button
                        type="button"
                        className="search-clear"
                        disabled={
                          busy ||
                          Boolean(pendingOrder) ||
                          orderPhase === 'blocked'
                        }
                        onClick={() => void changeOrder(order, 'cancel')}
                      >
                        Siparişi iptal et
                      </button>
                    </>
                  ) : (
                    <PaymentReceipt order={order} />
                  )}
                  {order.status === 'PAID' && !order.refund && (
                    <button
                      type="button"
                      className="search-clear"
                      disabled={busy}
                      onClick={() => void changeOrder(order, 'refund')}
                    >
                      Tam iade iste
                    </button>
                  )}
                </details>
              ))}
            </div>
          ))}
      </section>

      <dialog
        ref={dialogRef}
        className="payment-dialog"
        aria-labelledby="payment-dialog-title"
        onCancel={(event) => {
          event.preventDefault()
          closeDialog()
        }}
      >
        <header className="payment-dialog-header">
          <div>
            <p className="checkout-eyebrow">SEPETİM · IYZICO SANDBOX</p>
            <h2 id="payment-dialog-title">Test ödeme ekranı</h2>
          </div>
          <button
            type="button"
            className="search-clear"
            disabled={busy}
            onClick={closeDialog}
          >
            Kapat
          </button>
        </header>
        <p className="payment-demo-banner">
          Bu bir iyzico sandbox test ödemesidir; gerçek ücret alınmaz. Test
          kartı ve 3D Secure işlemleri yalnızca iyzico test sayfasında yapılır.
        </p>
        {config.status === 'loading' && (
          <p className="checkout-note" role="status">
            Test ödeme hizmeti kontrol ediliyor…
          </p>
        )}
        {config.status === 'ready' && !config.config.configured && (
          <div className="payment-setup-notice" role="status">
            <h3>İyzico sandbox kurulumu tamamlanmamış</h3>
            <p>
              {config.config.message ||
                'Test ödeme hizmeti henüz kullanıma hazır değil.'}
            </p>
            <button
              type="button"
              className="search-clear"
              disabled={busy}
              onClick={refreshConfig}
            >
              Ödeme hizmetini yeniden kontrol et
            </button>
          </div>
        )}
        {config.status === 'error' && (
          <div role="alert">
            <p className="checkout-note">
              Test ödeme hizmeti kontrol edilemedi. Yeni sipariş hazırlanmadı.
            </p>
            <button
              type="button"
              className="search-clear"
              disabled={busy}
              onClick={refreshConfig}
            >
              Ödeme hizmetini yeniden kontrol et
            </button>
          </div>
        )}
        {orderError && (
          <p className="account-error" role="alert">
            {orderError}
          </p>
        )}
        {paymentError && (
          <p className="account-error" role="alert">
            {paymentError}
          </p>
        )}
        {(orderPhase === 'denied' ||
          paymentPhase === 'denied' ||
          history.status === 'denied' ||
          config.status === 'denied') && (
          <p className="account-error" role="alert">
            Oturumun geçerli değil. Çıkış yapıp aynı müşteri hesabınla tekrar
            giriş yap. İşlem kayıtların sonucu güvenle kontrol edebilmen için
            korunuyor.
          </p>
        )}
        {orderPhase === 'blocked' && (
          <button
            type="button"
            className="search-clear"
            onClick={rereadOrderAttempt}
          >
            Sipariş işlem kaydını yeniden oku
          </button>
        )}
        {paymentPhase === 'blocked' && (
          <button
            type="button"
            className="search-clear"
            onClick={rereadPaymentAttempt}
          >
            Ödeme işlem kaydını yeniden oku
          </button>
        )}
        {orderPhase === 'submitting' && (
          <p className="payment-progress" role="status">
            Stoklar kontrol ediliyor ve sunucu sipariş tutarı hazırlanıyor…
          </p>
        )}
        {orderPhase === 'uncertain' && (
          <div className="checkout-uncertain">
            <p>
              Sipariş hazırlanmış olabilir. Aynı isteği yeniden göndermek ikinci
              sipariş oluşturmaz.
            </p>
            <button
              type="button"
              className="detail-button"
              disabled={busy}
              onClick={() => {
                const attempt = orderAttemptRef.current
                if (attempt) void sendOrder(attempt)
              }}
            >
              Kaydedilmiş siparişi kontrol et
            </button>
          </div>
        )}
        {displayedOrder ? (
          <>
            <OrderSummary order={displayedOrder} />
            {actionFeedback?.orderId === displayedOrder.id && (
              <p
                className={
                  actionFeedback.error ? 'account-error' : 'checkout-note'
                }
                role={actionFeedback.error ? 'alert' : 'status'}
              >
                {actionFeedback.message}
              </p>
            )}
            {isTerminalOrder(displayedOrder) ? (
              <PaymentReceipt order={displayedOrder} />
            ) : (
              <div className="payment-provider">
                <div className="payment-provider-info">
                  <strong>iyzico sandbox</strong>
                  <p>
                    Test kartı bilgileri Sepetim üzerinde alınmaz. Ödeme, iyzico
                    test sayfasında tamamlanır ve sonuç sunucudan doğrulanır.
                  </p>
                </div>
                {checkout?.message && (
                  <p className="checkout-note">{checkout.message}</p>
                )}
                {readyUrl && checkout && (
                  <>
                    <button
                      type="button"
                      className="detail-button checkout-submit"
                      disabled={busy || expired}
                      onClick={() => redirectToCheckout(checkout)}
                    >
                      Test ödeme sayfasını yeniden aç
                    </button>
                    {expired && (
                      <p className="checkout-note">
                        Bu test ödeme oturumunun süresi dolmuş olabilir. Yeni
                        oturum oluşturmadan ödeme sonucunu kontrol et.
                      </p>
                    )}
                  </>
                )}
                {!checkout && paymentPhase === 'idle' && (
                  <button
                    type="button"
                    className="detail-button checkout-submit"
                    disabled={!canInitialize || busy}
                    onClick={() => startCheckout(displayedOrder)}
                  >
                    iyzico test sayfasına git
                  </button>
                )}
                <button
                  type="button"
                  className="search-clear"
                  disabled={
                    busy || Boolean(pendingOrder) || orderPhase === 'blocked'
                  }
                  onClick={() => void changeOrder(displayedOrder, 'cancel')}
                >
                  Siparişi iptal et
                </button>
                <p className="checkout-note">
                  Ödeme sonucu belirsizse sipariş açık kalır. Sonucu
                  Siparişlerim bölümünden tekrar kontrol edebilirsin.
                </p>
              </div>
            )}
          </>
        ) : !hasUnresolved ? (
          <div className="payment-empty-preview">
            <p className="checkout-note">
              Ödeme hizmeti hazır olduğunda sipariş hazırlanır; ürünler, adres
              ve sunucuda hesaplanan toplam burada gösterilir.
            </p>
            <button
              type="button"
              className="detail-button"
              disabled={!canPrepare || busy}
              onClick={prepareOrder}
            >
              Siparişi hazırla
            </button>
          </div>
        ) : null}
        {paymentPhase === 'submitting' && (
          <p className="payment-progress" role="status">
            iyzico test ödeme oturumu kontrol ediliyor…
          </p>
        )}
        {(resumeOrderId ||
          pendingPayment ||
          (displayedOrder && !isTerminalOrder(displayedOrder))) &&
          paymentPhase !== 'blocked' && (
            <div
              className={
                paymentPhase === 'uncertain'
                  ? 'checkout-uncertain'
                  : 'payment-verify-actions'
              }
            >
              {paymentPhase === 'uncertain' && (
                <p>
                  Sonuç henüz doğrulanmadı. Sipariş ödeme bekliyor; yeni ödeme
                  oturumu başlatılmaz. Aynı işlemin sonucunu kontrol
                  edebilirsin.
                </p>
              )}
              <button
                type="button"
                className="search-clear"
                disabled={busy || orderPhase !== 'idle'}
                onClick={verifyCheckout}
              >
                Ödeme sonucunu kontrol et
              </button>
              {allowInitRetry && pendingPayment && (
                <button
                  type="button"
                  className="detail-button"
                  disabled={busy || !providerConfigured}
                  onClick={retryInitialize}
                >
                  Aynı test ödeme oturumu isteğini yeniden dene
                </button>
              )}
            </div>
          )}
        <footer className="payment-dialog-footer">
          <button
            type="button"
            className="search-clear"
            disabled={busy}
            onClick={closeDialog}
          >
            {displayedOrder && isTerminalOrder(displayedOrder)
              ? 'Alışverişe dön'
              : 'Geri dön'}
          </button>
        </footer>
      </dialog>
    </>
  )
}
export default CheckoutPanel
