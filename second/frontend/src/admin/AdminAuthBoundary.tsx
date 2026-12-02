import { useEffect, useState, type FormEvent, type PropsWithChildren } from 'react'
import { AdminSessionContext, setAdminSession, showAdminLogin, type AdminSession } from './auth'
import { createAdminActivityTracker } from './adminActivity'
import { getAuthExpiry, getAuthMe, login, postActivity } from './api/auth'
import './admin.css'

export function AdminAuthBoundary({ children }: PropsWithChildren) {
  const [session, setSession] = useState<AdminSession | null>(null)
  const [checking, setChecking] = useState(true)
  const [checkError, setCheckError] = useState('')
  const [attempt, setAttempt] = useState(0)
  const [error, setError] = useState('')
  const [submitting, setSubmitting] = useState(false)

  useEffect(() => {
    document.body.classList.add('admin-page')
    document.title = '管理者ログイン｜HAL CINEMA'
    const expired = () => { setAdminSession(null); setSession(null); showAdminLogin() }
    window.addEventListener('admin-session-expired', expired)
    return () => { document.body.classList.remove('admin-page'); window.removeEventListener('admin-session-expired', expired) }
  }, [])

  useEffect(() => {
    let cancelled = false
    async function check() {
      try {
        const data = await getAuthMe()
        if (cancelled) return
        if (!data) { setAdminSession(null); showAdminLogin(); return }
        if (window.location.pathname.replace(/\/+$/, '') === '/admin/login') { window.location.replace('/admin'); return }
        setAdminSession(data); setSession(data)
      } catch { if (!cancelled) setCheckError('認証状態を確認できませんでした。接続を確認して再試行してください。') }
      finally { if (!cancelled) setChecking(false) }
    }
    void check()
    return () => { cancelled = true }
  }, [attempt])

  useEffect(() => {
    if (!session) return
    const tracker = createAdminActivityTracker(session, {
      now: Date.now,
      schedule: (callback, delay) => { const id = window.setTimeout(callback, delay); return () => window.clearTimeout(id) },
      sendActivity: postActivity,
      checkSession: getAuthExpiry,
      onExpired: () => { setAdminSession(null); setSession(null); showAdminLogin() },
    })
    const onInput = (event: Event) => { if (event.isTrusted) void tracker.activity() }
    const onResume = () => { void tracker.checkExpiry() }
    const events = ['pointerdown', 'keydown', 'input', 'wheel', 'touchstart']
    for (const event of events) window.addEventListener(event, onInput, { passive: true, capture: true })
    window.addEventListener('focus', onResume)
    document.addEventListener('visibilitychange', onResume)
    return () => {
      tracker.stop()
      for (const event of events) window.removeEventListener(event, onInput, true)
      window.removeEventListener('focus', onResume)
      document.removeEventListener('visibilitychange', onResume)
    }
  }, [session])

  async function handleLogin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    setSubmitting(true); setError('')
    try {
      const data = await login(String(form.get('id') ?? ''), String(form.get('password') ?? ''))
      setAdminSession(data)
      const next = new URLSearchParams(window.location.search).get('next') ?? '/admin'
      // Only an internal admin URL may be used as the return destination.
      const destination = new URL(next, window.location.origin)
      window.location.replace(destination.origin === window.location.origin &&
        (destination.pathname === '/admin' || destination.pathname.startsWith('/admin/')) &&
        destination.pathname.replace(/\/+$/, '') !== '/admin/login' ? destination.href : '/admin')
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'サーバーに接続できませんでした。') }
    finally { setSubmitting(false) }
  }

  if (session) return <AdminSessionContext.Provider value={session}>{children}</AdminSessionContext.Provider>
  return <main className="admin admin-auth"><section className="admin-card admin-auth__card" aria-labelledby="admin-login-title">
    <p className="admin-eyebrow">HAL CINEMA / ADMIN CONSOLE</p>
    <h1 id="admin-login-title" className="admin-heading">管理者ログイン</h1>
    {checking ? <p role="status">認証状態を確認しています…</p> : checkError ? <>
      <p role="alert">{checkError}</p>
      <button className="admin-btn admin-btn--primary" onClick={() => { setCheckError(''); setChecking(true); setAttempt(value => value + 1) }}>再試行</button>
    </> : <form className="admin-auth__form" onSubmit={handleLogin}>
      <label className="admin-field"><span className="admin-field__label">ログインID</span>
        <input className="admin-input" name="id" autoComplete="username" required maxLength={128} autoFocus />
      </label>
      <label className="admin-field"><span className="admin-field__label">パスワード</span>
        <input className="admin-input" name="password" type="password" autoComplete="current-password" required />
      </label>
      {error && <p className="admin-field__error" role="alert">{error}</p>}
      <button className="admin-btn admin-btn--primary" type="submit" disabled={submitting}>{submitting ? 'ログインしています…' : 'ログイン'}</button>
    </form>}
  </section>
    <a className="admin-auth__back" href="/">一般サイトへ戻る</a>
  </main>
}
