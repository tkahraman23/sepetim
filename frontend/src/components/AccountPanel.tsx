import { useEffect, useRef, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'

type User = {
  id: number
  name: string
  email: string
  role: 'CUSTOMER' | 'ADMIN'
}

type AccountState =
  | { status: 'loading' }
  | { status: 'anonymous' }
  | { status: 'error' }
  | { status: 'authenticated'; user: User }

type FormMode = 'login' | 'register'

type Props = {
  children: (accountControls: ReactNode, user: User) => ReactNode
}

async function readError(response: Response, fallback: string) {
  if (response.status === 429) return 'Çok fazla deneme yaptın. Bir dakika sonra tekrar dene.'
  if (response.status >= 500) return fallback

  try {
    const body: unknown = await response.json()
    if (typeof body === 'object' && body !== null && 'message' in body) {
      if (typeof body.message === 'string') return body.message
      if (Array.isArray(body.message) && body.message.every((item) => typeof item === 'string')) {
        return body.message.join(' ')
      }
    }
  } catch {
    // Yanıt okunamazsa işlemin genel hata mesajı gösterilir.
  }

  return fallback
}

function AccountForm({ onAuthenticated }: {
  onAuthenticated: (user: User) => void
}) {
  const requestRef = useRef<AbortController | null>(null)
  const [mode, setMode] = useState<FormMode>('login')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const isRegister = mode === 'register'
  const title = isRegister ? 'Hesap oluştur' : 'Giriş yap'

  useEffect(() => () => requestRef.current?.abort(), [])

  function changeMode(nextMode: FormMode) {
    if (requestRef.current || nextMode === mode) return
    setMode(nextMode)
    setError('')
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (requestRef.current) return

    const values = new FormData(event.currentTarget)
    const email = String(values.get('email') ?? '').trim()
    const password = String(values.get('password') ?? '')
    const payload = isRegister
      ? { name: String(values.get('name') ?? '').trim(), email, password }
      : { email, password }
    const controller = new AbortController()
    requestRef.current = controller
    setBusy(true)
    setError('')

    try {
      const response = await fetch(`/api/auth/${mode}`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: controller.signal,
      })

      if (!response.ok) {
        const message = await readError(response, isRegister
          ? 'Hesap oluşturulamadı. Lütfen tekrar dene.'
          : 'Giriş yapılamadı. Lütfen tekrar dene.')
        if (!controller.signal.aborted) setError(message)
        return
      }

      const user: User = await response.json()
      if (!controller.signal.aborted) onAuthenticated(user)
    } catch {
      if (!controller.signal.aborted) {
        setError('Sunucuya ulaşılamadı. Bağlantını kontrol edip tekrar dene.')
      }
    } finally {
      if (!controller.signal.aborted) {
        requestRef.current = null
        setBusy(false)
      }
    }
  }

  return (
    <>
      <div className="account-actions account-switch" role="group" aria-label="Hesap işlemi seçimi">
        <button
          type="button"
          className={isRegister ? 'search-clear' : 'detail-button'}
          aria-pressed={!isRegister}
          disabled={busy}
          onClick={() => changeMode('login')}
        >
          Giriş yap
        </button>
        <button
          type="button"
          className={isRegister ? 'detail-button' : 'search-clear'}
          aria-pressed={isRegister}
          disabled={busy}
          onClick={() => changeMode('register')}
        >
          Kayıt ol
        </button>
      </div>

      <form
        key={mode}
        className="account-form"
        aria-label={title}
        onSubmit={(event) => { void submit(event) }}
      >
        <fieldset disabled={busy}>
          {isRegister && (
            <label>
              Ad soyad
              <input name="name" autoComplete="name" required minLength={2} maxLength={100} />
            </label>
          )}
          <label>
            E-posta
            <input name="email" type="email" autoComplete="username" required maxLength={254} />
          </label>
          <label>
            Parola
            <input
              name="password"
              type="password"
              autoComplete={isRegister ? 'new-password' : 'current-password'}
              required
              minLength={isRegister ? 15 : 1}
              maxLength={128}
              aria-describedby={isRegister ? 'account-password-help' : undefined}
            />
          </label>
          {isRegister && (
            <p className="account-note" id="account-password-help">Parolan 15–128 karakter olmalı.</p>
          )}
          {error && <p className="account-error" role="alert">{error}</p>}
          <button type="submit" className="detail-button">
            {busy ? 'İşlem yapılıyor…' : title}
          </button>
        </fieldset>
      </form>
    </>
  )
}

function AccountPanel({ children }: Props) {
  const [state, setState] = useState<AccountState>({ status: 'loading' })
  const [retryCount, setRetryCount] = useState(0)
  const [loggingOut, setLoggingOut] = useState(false)
  const [logoutError, setLogoutError] = useState('')
  const logoutRequest = useRef<AbortController | null>(null)

  useEffect(() => {
    const controller = new AbortController()

    async function loadAccount() {
      setState({ status: 'loading' })
      try {
        const response = await fetch('/api/auth/me', {
          credentials: 'same-origin',
          signal: controller.signal,
        })
        if (controller.signal.aborted) return
        if (response.status === 401) {
          setState({ status: 'anonymous' })
          return
        }
        if (!response.ok) throw new Error('Hesap bilgileri yüklenemedi.')

        const user: User = await response.json()
        if (!controller.signal.aborted) setState({ status: 'authenticated', user })
      } catch {
        if (!controller.signal.aborted) setState({ status: 'error' })
      }
    }

    void loadAccount()
    return () => controller.abort()
  }, [retryCount])

  useEffect(() => () => logoutRequest.current?.abort(), [])

  async function logout() {
    if (logoutRequest.current) return
    const controller = new AbortController()
    logoutRequest.current = controller
    setLoggingOut(true)
    setLogoutError('')

    try {
      const response = await fetch('/api/auth/logout', {
        method: 'POST',
        credentials: 'same-origin',
        signal: controller.signal,
      })
      if (!response.ok) throw new Error('Çıkış yapılamadı.')
      if (!controller.signal.aborted) setState({ status: 'anonymous' })
    } catch {
      if (!controller.signal.aborted) {
        setLogoutError('Çıkış yapılamadı. Lütfen tekrar dene.')
      }
    } finally {
      if (!controller.signal.aborted) {
        logoutRequest.current = null
        setLoggingOut(false)
      }
    }
  }

  if (state.status === 'authenticated') {
    return children(
      <section className="account-panel" aria-label="Hesabım">
        <div className="account-identity">
          <h2>Merhaba, {state.user.name}</h2>
          <span className="account-role">{state.user.role === 'ADMIN' ? 'Yönetici' : 'Müşteri'}</span>
          <p className="account-note">{state.user.email}</p>
          {logoutError && <p className="account-error" role="alert">{logoutError}</p>}
        </div>
        <button type="button" className="search-clear" disabled={loggingOut} onClick={() => { void logout() }}>
          {loggingOut ? 'Çıkış yapılıyor…' : 'Çıkış yap'}
        </button>
      </section>,
      state.user,
    )
  }

  return (
    <main className="auth-screen">
      <section className="auth-card" aria-labelledby="account-title">
        <p className="auth-brand">Sepetim</p>
        <h1 id="account-title">Hesabım</h1>
        <p className="account-note">Alışverişe başlamak için giriş yap veya hesap oluştur.</p>

        {state.status === 'loading' && <p role="status">Oturumun kontrol ediliyor…</p>}
        {state.status === 'error' && (
          <div className="auth-error">
            <p className="account-error" role="alert">Hesap bilgileri yüklenemedi. Lütfen tekrar dene.</p>
            <button type="button" className="search-clear" onClick={() => setRetryCount((count) => count + 1)}>
              Tekrar dene
            </button>
          </div>
        )}
        {state.status === 'anonymous' && (
          <AccountForm onAuthenticated={(user) => {
            setState({ status: 'authenticated', user })
            setLogoutError('')
          }} />
        )}
      </section>
    </main>
  )
}

export default AccountPanel
