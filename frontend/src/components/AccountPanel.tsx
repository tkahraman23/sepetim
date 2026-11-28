import { useEffect, useRef, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import BrandLogo from './BrandLogo.tsx'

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

type FormMode = 'login' | 'register' | 'forgot-password'
type SettingsMode = 'profile' | 'change-password'
type MutationOptions = {
  method?: 'POST' | 'PATCH'
  accountId?: number
  fallback: string
  onSuccess: (response: Response, signal: AbortSignal) => void | Promise<void>
}

type Props = {
  children: (accountControls: ReactNode, user: User) => ReactNode
}

const RESET_LINK_SENT =
  'Bu e-posta adresiyle bir hesap varsa parola sıfırlama bağlantısı gönderdik.'
const PASSWORD_CHANGED = 'Parolan güncellendi.'
const PASSWORD_RESET = 'Parolan sıfırlandı. Yeni parolanla giriş yapabilirsin.'

async function readError(response: Response, fallback: string) {
  if (response.status === 429)
    return 'Çok fazla deneme yaptın. Bir süre bekleyip tekrar dene.'
  if (response.status >= 500) return fallback

  try {
    const body: unknown = await response.json()
    if (typeof body === 'object' && body !== null && 'message' in body) {
      if (typeof body.message === 'string') return body.message
      if (
        Array.isArray(body.message) &&
        body.message.every((item) => typeof item === 'string')
      ) {
        return body.message.join(' ')
      }
    }
  } catch {
    // Yanıt okunamazsa işlemin genel hata mesajı gösterilir.
  }

  return fallback
}

function useAccountRequest() {
  const requestRef = useRef<AbortController | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => () => requestRef.current?.abort(), [])

  async function send(
    path: string,
    body: Record<string, string>,
    options: MutationOptions,
  ) {
    if (requestRef.current) return
    const controller = new AbortController()
    requestRef.current = controller
    setBusy(true)
    setError('')

    try {
      const response = await fetch('/api/auth/' + path, {
        method: options.method ?? 'POST',
        credentials: 'same-origin',
        headers: {
          'Content-Type': 'application/json',
          ...(options.accountId === undefined
            ? {}
            : { 'X-Sepetim-Account-Id': String(options.accountId) }),
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      })

      if (!response.ok) {
        const message = await readError(response, options.fallback)
        if (!controller.signal.aborted) setError(message)
      } else if (!controller.signal.aborted) {
        await options.onSuccess(response, controller.signal)
      }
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

  return { busy, error, setError, send }
}

function field(values: FormData, name: string) {
  return String(values.get(name) ?? '')
}

const NEW_PASSWORD_MIN = 8
const NEW_PASSWORD_MAX = 128
const PASSWORD_LENGTH_HELP =
  'Parolan ' + NEW_PASSWORD_MIN + '–' + NEW_PASSWORD_MAX + ' karakter olmalı.'

function validateNewPassword(password: string, confirmation?: string) {
  const length = Array.from(password).length
  if (length < NEW_PASSWORD_MIN || length > NEW_PASSWORD_MAX)
    return PASSWORD_LENGTH_HELP
  if (confirmation !== undefined && password !== confirmation)
    return 'Parolalar eşleşmiyor.'
  return ''
}

function NewPasswordFields() {
  return (
    <>
      <label>
        Yeni parola
        <input
          name="newPassword"
          type="password"
          autoComplete="new-password"
          required
          maxLength={256}
          aria-describedby="new-account-password-help"
        />
      </label>
      <p className="account-note" id="new-account-password-help">
        {PASSWORD_LENGTH_HELP}
      </p>
      <label>
        Yeni parola tekrar
        <input
          name="confirmation"
          type="password"
          autoComplete="new-password"
          required
          maxLength={256}
        />
      </label>
    </>
  )
}

function AccountForm({
  onAuthenticated,
}: {
  onAuthenticated: (user: User) => void
}) {
  const { busy, error, setError, send } = useAccountRequest()
  const [mode, setMode] = useState<FormMode>('login')
  const [resetLinkSent, setResetLinkSent] = useState(false)
  const emailRef = useRef<HTMLInputElement>(null)
  const [draftEmail, setDraftEmail] = useState('')
  const isRegister = mode === 'register'
  const isForgot = mode === 'forgot-password'
  const title = isForgot
    ? 'Sıfırlama bağlantısı gönder'
    : isRegister
      ? 'Hesap oluştur'
      : 'Giriş yap'

  function changeMode(nextMode: FormMode) {
    if (busy || nextMode === mode) return
    if (emailRef.current) setDraftEmail(emailRef.current.value)
    setMode(nextMode)
    setError('')
    setResetLinkSent(false)
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()

    const values = new FormData(event.currentTarget)
    const email = field(values, 'email').trim()
    const password = field(values, 'password')
    if (isRegister) {
      const validationError = validateNewPassword(password)
      if (validationError) {
        setError(validationError)
        return
      }
    }

    const payload: Record<string, string> = isForgot
      ? { email }
      : isRegister
        ? { name: field(values, 'name').trim(), email, password }
        : { email, password }

    await send(mode, payload, {
      fallback: isForgot
        ? 'Sıfırlama isteği gönderilemedi. Lütfen tekrar dene.'
        : isRegister
          ? 'Hesap oluşturulamadı. Lütfen tekrar dene.'
          : 'Giriş yapılamadı. Lütfen tekrar dene.',
      onSuccess: async (response, signal) => {
        if (isForgot) {
          setDraftEmail(email)
          setResetLinkSent(true)
          return
        }
        const user: User = await response.json()
        if (!signal.aborted) onAuthenticated(user)
      },
    })
  }

  return (
    <>
      {isForgot ? (
        <div className="account-recovery">
          <button
            type="button"
            className="search-clear"
            disabled={busy}
            onClick={() => changeMode('login')}
          >
            Girişe dön
          </button>
        </div>
      ) : (
        <div
          className="account-actions account-switch"
          role="group"
          aria-label="Hesap işlemi seçimi"
        >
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
      )}

      {resetLinkSent ? (
        <p className="account-note" role="status">
          {RESET_LINK_SENT}
        </p>
      ) : (
        <form
          key={mode}
          className="account-form"
          aria-label={title}
          onSubmit={(event) => {
            void submit(event)
          }}
        >
          <fieldset disabled={busy}>
            {isRegister && (
              <label>
                Ad soyad
                <input
                  name="name"
                  autoComplete="name"
                  required
                  minLength={2}
                  maxLength={100}
                />
              </label>
            )}
            <label>
              E-posta
              <input
                ref={emailRef}
                name="email"
                type="email"
                autoComplete="username"
                required
                maxLength={254}
                defaultValue={draftEmail}
              />
            </label>
            {!isForgot && (
              <label>
                Parola
                <input
                  name="password"
                  type="password"
                  autoComplete={
                    isRegister ? 'new-password' : 'current-password'
                  }
                  required
                  maxLength={256}
                  aria-describedby={
                    isRegister ? 'account-password-help' : undefined
                  }
                />
              </label>
            )}
            {isRegister && (
              <p className="account-note" id="account-password-help">
                {PASSWORD_LENGTH_HELP}
              </p>
            )}
            {error && (
              <p className="account-error" role="alert">
                {error}
              </p>
            )}
            <button type="submit" className="detail-button">
              {busy ? 'İşlem yapılıyor…' : title}
            </button>
            {mode === 'login' && (
              <button
                type="button"
                className="search-clear"
                onClick={() => changeMode('forgot-password')}
              >
                Parolamı unuttum
              </button>
            )}
          </fieldset>
        </form>
      )}
    </>
  )
}

function ResetPasswordForm({
  token,
  onClose,
  onReset,
}: {
  token: string
  onClose: () => void
  onReset: () => void
}) {
  const { busy, error, setError, send } = useAccountRequest()

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const values = new FormData(event.currentTarget)
    const newPassword = field(values, 'newPassword')
    const validationError = validateNewPassword(
      newPassword,
      field(values, 'confirmation'),
    )
    if (validationError) {
      setError(validationError)
      return
    }
    await send(
      'reset-password',
      { token, newPassword },
      {
        fallback: 'Parola sıfırlanamadı. Yeni bir bağlantı isteyebilirsin.',
        onSuccess: onReset,
      },
    )
  }

  return (
    <form
      className="account-form account-recovery"
      onSubmit={(event) => {
        void submit(event)
      }}
    >
      <fieldset disabled={busy}>
        <NewPasswordFields />
        {error && (
          <p className="account-error" role="alert">
            {error}
          </p>
        )}
        <button type="submit" className="detail-button">
          {busy ? 'Parola sıfırlanıyor…' : 'Parolayı sıfırla'}
        </button>
        <button type="button" className="search-clear" onClick={onClose}>
          Girişe dön
        </button>
      </fieldset>
    </form>
  )
}

function AccountSettings({
  user,
  onClose,
  onUpdate,
}: {
  user: User
  onClose: () => void
  onUpdate: (user: User) => void
}) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const { busy, error, setError, send } = useAccountRequest()
  const [mode, setMode] = useState<SettingsMode>('profile')
  const [notice, setNotice] = useState('')
  const isProfile = mode === 'profile'

  useEffect(() => {
    const dialog = dialogRef.current
    dialog?.showModal()
    return () => dialog?.close()
  }, [])

  function closeDialog() {
    if (busy) return
    dialogRef.current?.close()
    onClose()
  }

  function changeMode(nextMode: SettingsMode) {
    if (busy || nextMode === mode) return
    setMode(nextMode)
    setError('')
    setNotice('')
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    const values = new FormData(form)
    const newPassword = field(values, 'newPassword')
    setNotice('')
    if (!isProfile) {
      const validationError = validateNewPassword(
        newPassword,
        field(values, 'confirmation'),
      )
      if (validationError) {
        setError(validationError)
        return
      }
    }

    const payload: Record<string, string> = isProfile
      ? { name: field(values, 'name').trim() }
      : { currentPassword: field(values, 'currentPassword'), newPassword }
    await send(mode, payload, {
      method: isProfile ? 'PATCH' : 'POST',
      accountId: user.id,
      fallback: isProfile
        ? 'Profil güncellenemedi. Lütfen tekrar dene.'
        : 'Parola değiştirilemedi. Lütfen tekrar dene.',
      onSuccess: async (response, signal) => {
        const updatedUser: User = await response.json()
        if (signal.aborted) return
        if (!isProfile) form.reset()
        onUpdate(updatedUser)
        setNotice(isProfile ? 'Profilin güncellendi.' : PASSWORD_CHANGED)
      },
    })
  }

  return (
    <dialog
      ref={dialogRef}
      className="product-dialog account-dialog"
      aria-labelledby="account-settings-title"
      onCancel={(event) => {
        event.preventDefault()
        closeDialog()
      }}
    >
      <div className="detail-header">
        <h2 id="account-settings-title">Hesap ayarları</h2>
        <button
          type="button"
          className="search-clear"
          disabled={busy}
          onClick={closeDialog}
        >
          Kapat
        </button>
      </div>
      <div
        className="account-actions account-switch"
        role="group"
        aria-label="Hesap ayarı seçimi"
      >
        <button
          type="button"
          className={isProfile ? 'detail-button' : 'search-clear'}
          aria-pressed={isProfile}
          disabled={busy}
          onClick={() => changeMode('profile')}
        >
          Profil
        </button>
        <button
          type="button"
          className={isProfile ? 'search-clear' : 'detail-button'}
          aria-pressed={!isProfile}
          disabled={busy}
          onClick={() => changeMode('change-password')}
        >
          Parolayı değiştir
        </button>
      </div>
      <form
        key={mode}
        className="account-form"
        onSubmit={(event) => {
          void submit(event)
        }}
      >
        <fieldset disabled={busy}>
          {isProfile ? (
            <label>
              Ad soyad
              <input
                key={user.name}
                name="name"
                autoComplete="name"
                required
                minLength={2}
                maxLength={100}
                defaultValue={user.name}
              />
            </label>
          ) : (
            <>
              <label>
                Mevcut parola
                <input
                  name="currentPassword"
                  type="password"
                  autoComplete="current-password"
                  required
                  maxLength={256}
                />
              </label>
              <NewPasswordFields />
            </>
          )}
          {error && (
            <p className="account-error" role="alert">
              {error}
            </p>
          )}
          {notice && (
            <p className="account-note" role="status">
              {notice}
            </p>
          )}
          <button type="submit" className="detail-button">
            {busy
              ? 'Kaydediliyor…'
              : isProfile
                ? 'Profili kaydet'
                : 'Yeni parolayı kaydet'}
          </button>
        </fieldset>
      </form>
    </dialog>
  )
}

function AccountPanel({ children }: Props) {
  const [state, setState] = useState<AccountState>({ status: 'loading' })
  const [retryCount, setRetryCount] = useState(0)
  const [loggingOut, setLoggingOut] = useState(false)
  const [logoutError, setLogoutError] = useState('')
  const logoutRequest = useRef<AbortController | null>(null)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [resetToken, setResetToken] = useState(() =>
    new URLSearchParams(window.location.hash.slice(1)).get('resetPassword'),
  )
  const [signinNotice, setSigninNotice] = useState('')

  useEffect(() => {
    const url = new URL(window.location.href)
    const params = new URLSearchParams(url.hash.slice(1))
    if (params.has('resetPassword')) {
      params.delete('resetPassword')
      url.hash = params.toString()
      window.history.replaceState(window.history.state, '', url)
    }
  }, [])

  useEffect(() => {
    if (resetToken !== null) return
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
        if (!controller.signal.aborted)
          setState({ status: 'authenticated', user })
      } catch {
        if (!controller.signal.aborted) setState({ status: 'error' })
      }
    }

    void loadAccount()
    return () => controller.abort()
  }, [resetToken, retryCount])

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
          <span className="account-role">
            {state.user.role === 'ADMIN' ? 'Yönetici' : 'Müşteri'}
          </span>
          <p className="account-note">{state.user.email}</p>
          {logoutError && (
            <p className="account-error" role="alert">
              {logoutError}
            </p>
          )}
        </div>
        <div className="account-actions">
          <button
            type="button"
            className="search-clear"
            disabled={loggingOut}
            onClick={() => setSettingsOpen(true)}
          >
            Hesap ayarları
          </button>
          <button
            type="button"
            className="search-clear"
            disabled={loggingOut}
            onClick={() => {
              void logout()
            }}
          >
            {loggingOut ? 'Çıkış yapılıyor…' : 'Çıkış yap'}
          </button>
        </div>
        {settingsOpen && (
          <AccountSettings
            user={state.user}
            onClose={() => setSettingsOpen(false)}
            onUpdate={(user) => setState({ status: 'authenticated', user })}
          />
        )}
      </section>,
      state.user,
    )
  }

  return (
    <main className="auth-screen">
      <section className="auth-card" aria-labelledby="account-title">
        <div className="auth-brand">
          <BrandLogo />
        </div>
        <h1 id="account-title">
          {resetToken !== null ? 'Parola sıfırlama' : 'Hesabım'}
        </h1>
        {resetToken !== null ? (
          <ResetPasswordForm
            token={resetToken}
            onClose={() => setResetToken(null)}
            onReset={() => {
              setSigninNotice(PASSWORD_RESET)
              setResetToken(null)
            }}
          />
        ) : (
          <>
            <p className="account-note">
              Alışverişe başlamak için giriş yap veya hesap oluştur.
            </p>
            {state.status === 'loading' && (
              <p role="status">Oturumun kontrol ediliyor…</p>
            )}
            {state.status === 'error' && (
              <div className="auth-error">
                <p className="account-error" role="alert">
                  Hesap bilgileri yüklenemedi. Lütfen tekrar dene.
                </p>
                <button
                  type="button"
                  className="search-clear"
                  onClick={() => setRetryCount((count) => count + 1)}
                >
                  Tekrar dene
                </button>
              </div>
            )}
            {state.status === 'anonymous' && (
              <>
                {signinNotice && (
                  <p className="account-note" role="status">
                    {signinNotice}
                  </p>
                )}
                <AccountForm
                  onAuthenticated={(user) => {
                    setState({ status: 'authenticated', user })
                    setSigninNotice('')
                    setLogoutError('')
                  }}
                />
              </>
            )}
          </>
        )}
      </section>
    </main>
  )
}

export default AccountPanel
