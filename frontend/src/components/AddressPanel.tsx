import { useCallback, useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import './AddressPanel.css'
import type { AddressSelection } from '../orders.ts'

type Address = {
  id: number
  title: string
  recipientName: string
  phone: string
  city: string
  district: string
  neighborhood: string
  addressLine: string
  postalCode: string | null
  isSelected: boolean
}

type AddressInput = Omit<Address, 'id' | 'isSelected'>
type FormMode = { type: 'add' } | { type: 'edit'; address: Address }
type LoadState = 'loading' | 'ready' | 'error' | 'denied'

async function responseError(response: Response): Promise<string> {
  if (response.status >= 500)
    return 'Adres işlemi tamamlanamadı. Lütfen tekrar dene.'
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
    // Sunucu okunabilir hata göndermediyse genel mesaj kullanılır.
  }
  return 'Adres işlemi tamamlanamadı. Bilgileri kontrol edip tekrar dene.'
}

function AddressForm({
  mode,
  busy,
  error,
  onSave,
  onCancel,
}: {
  mode: FormMode
  busy: boolean
  error: string
  onSave: (value: AddressInput) => void
  onCancel: () => void
}) {
  const address = mode.type === 'edit' ? mode.address : undefined

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    const values = new FormData(event.currentTarget)
    const read = (field: string) => String(values.get(field) ?? '').trim()
    onSave({
      title: read('title'),
      recipientName: read('recipientName'),
      phone: read('phone'),
      city: read('city'),
      district: read('district'),
      neighborhood: read('neighborhood'),
      addressLine: read('addressLine'),
      postalCode: read('postalCode') || null,
    })
  }

  return (
    <form
      className="address-form"
      aria-label={
        mode.type === 'add'
          ? 'Yeni teslimat adresi'
          : 'Teslimat adresini düzenle'
      }
      onSubmit={submit}
    >
      <h3>{mode.type === 'add' ? 'Yeni adres ekle' : 'Adresi düzenle'}</h3>
      <fieldset disabled={busy}>
        <div className="address-form-grid">
          <label>
            Adres başlığı
            <input
              name="title"
              placeholder="Ev, iş…"
              required
              minLength={2}
              maxLength={40}
              defaultValue={address?.title ?? ''}
            />
          </label>
          <label>
            Alıcı adı soyadı
            <input
              name="recipientName"
              autoComplete="name"
              required
              minLength={2}
              maxLength={100}
              defaultValue={address?.recipientName ?? ''}
            />
          </label>
          <label>
            Telefon
            <input
              name="phone"
              type="tel"
              autoComplete="tel"
              placeholder="05xx xxx xx xx"
              required
              minLength={10}
              maxLength={24}
              defaultValue={address?.phone ?? ''}
            />
          </label>
          <label>
            İl
            <input
              name="city"
              autoComplete="address-level1"
              required
              minLength={2}
              maxLength={80}
              defaultValue={address?.city ?? ''}
            />
          </label>
          <label>
            İlçe
            <input
              name="district"
              autoComplete="address-level2"
              required
              minLength={2}
              maxLength={80}
              defaultValue={address?.district ?? ''}
            />
          </label>
          <label>
            Mahalle
            <input
              name="neighborhood"
              autoComplete="address-level3"
              required
              minLength={2}
              maxLength={100}
              defaultValue={address?.neighborhood ?? ''}
            />
          </label>
          <label className="address-form-wide">
            Açık adres
            <textarea
              name="addressLine"
              autoComplete="street-address"
              placeholder="Cadde, sokak, bina ve daire numarası"
              required
              minLength={10}
              maxLength={500}
              rows={3}
              defaultValue={address?.addressLine ?? ''}
            />
          </label>
          <label>
            Posta kodu (isteğe bağlı)
            <input
              name="postalCode"
              autoComplete="postal-code"
              inputMode="numeric"
              pattern="[0-9]{5}"
              maxLength={5}
              placeholder="5 haneli"
              defaultValue={address?.postalCode ?? ''}
            />
          </label>
        </div>
        {error && (
          <p className="account-error" role="alert">
            {error}
          </p>
        )}
        <div className="address-form-actions">
          <button className="detail-button" type="submit">
            {busy ? 'Kaydediliyor…' : 'Adresi kaydet'}
          </button>
          <button className="search-clear" type="button" onClick={onCancel}>
            Vazgeç
          </button>
        </div>
      </fieldset>
    </form>
  )
}

function AddressPanel({
  locked = false,
  onSelectionChange,
}: {
  locked?: boolean
  onSelectionChange?: (selection: AddressSelection) => void
}) {
  const [addresses, setAddresses] = useState<Address[]>([])
  const [status, setStatus] = useState<LoadState>('loading')
  const [expanded, setExpanded] = useState(false)
  const [mode, setMode] = useState<FormMode | null>(null)
  const [deleteId, setDeleteId] = useState<number | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const loadRef = useRef<AbortController | null>(null)
  const mutationRef = useRef<AbortController | null>(null)

  const deny = useCallback(() => {
    setAddresses([])
    setMode(null)
    setDeleteId(null)
    setError('')
    setNotice('')
    setStatus('denied')
    onSelectionChange?.({ status: 'denied', address: null })
  }, [onSelectionChange])

  const loadAddresses = useCallback(() => {
    loadRef.current?.abort()
    const controller = new AbortController()
    loadRef.current = controller
    return fetch('/api/addresses', {
      credentials: 'same-origin',
      cache: 'no-store',
      signal: controller.signal,
    })
      .then(async (response) => {
        if (controller.signal.aborted) return
        if (response.status === 401 || response.status === 403) {
          deny()
          return
        }
        if (!response.ok) throw new Error('Adresler yüklenemedi.')
        const result: Address[] = await response.json()
        if (!controller.signal.aborted) {
          setAddresses(result)
          setStatus('ready')
          onSelectionChange?.({
            status: 'ready',
            address: result.find((address) => address.isSelected) ?? null,
          })
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setStatus('error')
          onSelectionChange?.({ status: 'error', address: null })
        }
      })
      .finally(() => {
        if (loadRef.current === controller) loadRef.current = null
      })
  }, [deny, onSelectionChange])

  useEffect(() => {
    void loadAddresses()
    return () => {
      loadRef.current?.abort()
      mutationRef.current?.abort()
    }
  }, [loadAddresses])

  function openForm(nextMode: FormMode) {
    if (mutationRef.current || locked) return
    setExpanded(true)
    setMode(nextMode)
    setDeleteId(null)
    setError('')
    setNotice('')
  }

  async function mutate(
    path: string,
    method: 'POST' | 'PUT' | 'PATCH' | 'DELETE',
    message: string,
    body?: AddressInput,
  ) {
    if (mutationRef.current || locked || status !== 'ready') return
    const controller = new AbortController()
    mutationRef.current = controller
    setBusy(true)
    onSelectionChange?.({ status: 'loading', address: null })
    setError('')
    setNotice('')
    try {
      const response = await fetch(path, {
        method,
        credentials: 'same-origin',
        signal: controller.signal,
        ...(body
          ? {
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(body),
            }
          : {}),
      })
      if (controller.signal.aborted) return
      if (response.status === 401 || response.status === 403) {
        deny()
        return
      }
      if (!response.ok) {
        const message = await responseError(response)
        if (!controller.signal.aborted) {
          setError(message)
          onSelectionChange?.({
            status: 'ready',
            address: addresses.find((address) => address.isSelected) ?? null,
          })
        }
        return
      }
      setMode(null)
      setDeleteId(null)
      setNotice(message)
      // Kaydetme tamamlandıktan sonra form kapanır; yenileme hatası tekrar POST üretmez.
      setStatus('loading')
      await loadAddresses()
    } catch {
      if (!controller.signal.aborted) {
        setError('Sunucuya ulaşılamadı. Bağlantını kontrol edip tekrar dene.')
        onSelectionChange?.({
          status: 'ready',
          address: addresses.find((address) => address.isSelected) ?? null,
        })
      }
    } finally {
      if (!controller.signal.aborted) {
        mutationRef.current = null
        setBusy(false)
      }
    }
  }

  function save(value: AddressInput) {
    if (!mode) return
    void mutate(
      mode.type === 'add'
        ? '/api/addresses'
        : `/api/addresses/${mode.address.id}`,
      mode.type === 'add' ? 'POST' : 'PUT',
      mode.type === 'add'
        ? 'Teslimat adresin kaydedildi.'
        : 'Teslimat adresin güncellendi.',
      value,
    )
  }

  const selected = addresses.find((address) => address.isSelected)
  const showManager = expanded || addresses.length === 0

  return (
    <section className="address-panel" aria-labelledby="delivery-address-title">
      <div className="address-heading">
        <div>
          <p className="address-eyebrow">TESLİMAT BİLGİLERİN</p>
          <h2 id="delivery-address-title">Teslimat adresim</h2>
        </div>
        {status === 'ready' && addresses.length > 0 && (
          <button
            className="search-clear"
            type="button"
            aria-expanded={expanded}
            aria-controls="address-manager"
            disabled={busy || locked}
            onClick={() => setExpanded((value) => !value)}
          >
            {expanded ? 'Adresleri gizle' : 'Adresleri yönet'}
          </button>
        )}
      </div>
      {status === 'loading' && (
        <p className="address-note" role="status">
          Adreslerin yükleniyor…
        </p>
      )}
      {status === 'denied' && (
        <p className="account-error" role="alert">
          Oturumun geçerli değil. Adreslerini görmek için çıkış yapıp tekrar
          giriş yap.
        </p>
      )}
      {status === 'error' && (
        <div className="address-load-error" role="alert">
          <p>Adresler yüklenemedi. Bağlantını kontrol edip tekrar dene.</p>
          <button
            className="search-clear"
            type="button"
            disabled={busy || locked}
            onClick={() => {
              setStatus('loading')
              onSelectionChange?.({ status: 'loading', address: null })
              void loadAddresses()
            }}
          >
            Adresleri yeniden yükle
          </button>
        </div>
      )}
      {notice && (
        <p className="address-notice" role="status">
          {notice}
        </p>
      )}
      {error && !mode && (
        <p className="account-error" role="alert">
          {error}
        </p>
      )}
      {status === 'ready' && (
        <>
          {selected && (
            <div className="address-selected-summary">
              <span className="address-selected-label">
                Seçili teslimat adresi
              </span>
              <strong>{selected.title}</strong>
              <p>
                {selected.neighborhood}, {selected.addressLine}
              </p>
              <p>
                {selected.district} / {selected.city}
                {selected.postalCode ? ` · ${selected.postalCode}` : ''}
              </p>
            </div>
          )}
          {showManager && (
            <div id="address-manager" className="address-manager">
              {addresses.length === 0 ? (
                <p className="address-note">
                  Henüz kayıtlı adresin yok. İlk eklediğin adres teslimat
                  adresin olarak seçilir.
                </p>
              ) : (
                <div className="address-cards">
                  {addresses.map((address) => (
                    <article
                      className={`address-card${address.isSelected ? ' selected' : ''}`}
                      key={address.id}
                    >
                      <div className="address-card-heading">
                        <h3>{address.title}</h3>
                        {address.isSelected && (
                          <span className="address-card-badge">Seçili</span>
                        )}
                      </div>
                      <p className="address-recipient">
                        {address.recipientName} · {address.phone}
                      </p>
                      <p>
                        {address.neighborhood}, {address.addressLine}
                      </p>
                      <p>
                        {address.district} / {address.city}
                        {address.postalCode ? ` · ${address.postalCode}` : ''}
                      </p>
                      <div className="address-card-actions">
                        {!address.isSelected && (
                          <button
                            className="detail-button"
                            type="button"
                            disabled={busy || locked}
                            onClick={() => {
                              void mutate(
                                `/api/addresses/${address.id}/select`,
                                'PATCH',
                                'Teslimat adresin seçildi.',
                              )
                            }}
                          >
                            Teslimat adresi seç
                          </button>
                        )}
                        <button
                          className="search-clear"
                          type="button"
                          aria-label={`${address.title} adresini düzenle`}
                          disabled={busy || locked}
                          onClick={() => openForm({ type: 'edit', address })}
                        >
                          Düzenle
                        </button>
                        <button
                          className="address-delete-button"
                          type="button"
                          aria-label={`${address.title} adresini sil`}
                          disabled={busy || locked}
                          onClick={() => {
                            setDeleteId(address.id)
                            setError('')
                            setNotice('')
                          }}
                        >
                          Sil
                        </button>
                      </div>
                      {deleteId === address.id && (
                        <div className="address-delete-confirm">
                          <p>
                            “{address.title}” adresi silinsin mi?
                            {address.isSelected && addresses.length > 1
                              ? ' Kalan adreslerinden biri otomatik seçilecek.'
                              : ''}
                          </p>
                          <div>
                            <button
                              type="button"
                              className="address-delete-button"
                              disabled={busy || locked}
                              onClick={() => {
                                void mutate(
                                  `/api/addresses/${address.id}`,
                                  'DELETE',
                                  'Adres silindi.',
                                )
                              }}
                            >
                              {busy ? 'Siliniyor…' : 'Adresi sil'}
                            </button>
                            <button
                              type="button"
                              className="search-clear"
                              disabled={busy || locked}
                              onClick={() => setDeleteId(null)}
                            >
                              Vazgeç
                            </button>
                          </div>
                        </div>
                      )}
                    </article>
                  ))}
                </div>
              )}
              {!mode && (
                <div className="address-add-row">
                  <button
                    className="detail-button"
                    type="button"
                    disabled={busy || locked || addresses.length >= 20}
                    onClick={() => openForm({ type: 'add' })}
                  >
                    Yeni adres ekle
                  </button>
                  <span className="address-note">
                    {addresses.length}/20 kayıtlı adres
                  </span>
                </div>
              )}
              {mode && (
                <AddressForm
                  key={mode.type === 'edit' ? `edit:${mode.address.id}` : 'add'}
                  mode={mode}
                  busy={busy || locked}
                  error={error}
                  onSave={save}
                  onCancel={() => {
                    setMode(null)
                    setError('')
                  }}
                />
              )}
            </div>
          )}
        </>
      )}
    </section>
  )
}

export default AddressPanel
