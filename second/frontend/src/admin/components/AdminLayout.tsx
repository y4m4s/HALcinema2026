import { useEffect, useId, useRef, useState, type PropsWithChildren, type ReactNode } from 'react'
import '../admin.css'
import { logoutAdmin, useAdminSession } from '../auth'
import { ADMIN_SCREEN_NAMES } from '../constants'

export type AdminNavKey = 'dashboard' | 'movies' | 'new' | 'schedules' | 'sales' | 'reservations' | 'tickets' | 'admissions'

// sub: 直前の機能の下に字下げして表示する項目
const NAV_ITEMS: { key: AdminNavKey; label: string; href: string; sub?: boolean }[] = [
  { key: 'dashboard', label: 'ダッシュボード', href: '/admin' },
  { key: 'movies', label: ADMIN_SCREEN_NAMES.movies, href: '/admin/movies' },
  { key: 'new', label: '新規映画登録', href: '/admin/movies/new', sub: true },
  { key: 'schedules', label: ADMIN_SCREEN_NAMES.schedules, href: '/admin/schedules' },
  { key: 'sales', label: '売上管理', href: '/admin/sales' },
  { key: 'reservations', label: ADMIN_SCREEN_NAMES.reservations, href: '/admin/reservations' },
  { key: 'admissions', label: ADMIN_SCREEN_NAMES.admissions, href: '/admin/admissions' },
  { key: 'tickets', label: ADMIN_SCREEN_NAMES.tickets, href: '/admin/tickets' },
]

type AdminLayoutProps = PropsWithChildren<{
  active: AdminNavKey
  eyebrow: string
  title: string
  actions?: ReactNode
}>

export function AdminLayout({ active, eyebrow, title, actions, children }: AdminLayoutProps) {
  const session = useAdminSession()
  const [logoutError, setLogoutError] = useState('')
  const [loggingOut, setLoggingOut] = useState(false)
  const sidebarRef = useRef<HTMLElement>(null)
  const measureRef = useRef<HTMLDivElement>(null)
  const toggleRef = useRef<HTMLButtonElement>(null)
  const drawerRef = useRef<HTMLDialogElement>(null)
  const [collapsed, setCollapsed] = useState(false)
  const [open, setOpen] = useState(false)
  const navId = useId()
  useEffect(() => {
    const sidebar = sidebarRef.current, measure = measureRef.current
    if (!sidebar || !measure) return
    const update = () => {
      const style = getComputedStyle(sidebar)
      const width = sidebar.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)
      const compact = window.matchMedia('(max-width: 1024px)').matches && measure.scrollWidth > width
      setCollapsed(compact)
      if (!compact) setOpen(false)
    }
    const observer = new ResizeObserver(update)
    observer.observe(sidebar)
    observer.observe(measure)
    return () => observer.disconnect()
  }, [])
  useEffect(() => {
    const drawer = drawerRef.current
    if (!drawer) return
    if (!open) { if (drawer.open) drawer.close(); return }
    if (!drawer.open) drawer.showModal()
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { document.body.style.overflow = previousOverflow }
  }, [open])
  useEffect(() => {
    document.title = `${title}｜HAL CINEMA 管理システム`
    document.body.classList.add('admin-page')
    return () => document.body.classList.remove('admin-page')
  }, [title])

  return (
    <div className={`admin${active === 'schedules' ? ' admin--schedules' : active === 'dashboard' ? ' admin--dashboard' : ''}`}>
      <aside className="admin-sidebar" ref={sidebarRef}>
        <a className="admin-logo" href="/admin">
          <span className="admin-logo__name">HAL CINEMA</span>
          <span className="admin-logo__sub">ADMIN CONSOLE</span>
        </a>
        <div className="admin-nav-measure" ref={measureRef} aria-hidden="true">{NAV_ITEMS.map(item => <span className="admin-nav__item" key={item.key}>{item.label}</span>)}</div>
        {collapsed && <button type="button" className="admin-nav-toggle" ref={toggleRef} aria-label={open ? '管理メニューを閉じる' : '管理メニューを開く'} aria-expanded={open} aria-controls={navId} onClick={() => setOpen(value => !value)}>
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">{open ? <path d="m6 6 12 12M18 6 6 18" /> : <path d="M4 6h16M4 12h16M4 18h16" />}</svg>
        </button>}
        <nav className="admin-nav" aria-label="管理メニュー" hidden={collapsed}>
          {NAV_ITEMS.map((item) => (
            <a
              key={item.key}
              className={item.sub ? 'admin-nav__item admin-nav__item--sub' : 'admin-nav__item'}
              href={item.href}
              aria-current={item.key === active ? 'page' : undefined}
            >
              <span className="admin-nav__bar" aria-hidden="true" />
              {item.label}
            </a>
          ))}
        </nav>
        <div className="admin-user">
          <p className="admin-user__name">管理者：{session?.admin.loginId}</p>
          <button type="button" className="admin-user__logout" disabled={loggingOut} onClick={async () => {
            setLoggingOut(true); setLogoutError('')
            try { await logoutAdmin() } catch (error) { setLogoutError(error instanceof Error ? error.message : 'ログアウトに失敗しました。'); setLoggingOut(false) }
          }}>{loggingOut ? 'ログアウト中…' : 'ログアウト'}</button>
          {logoutError && <p role="alert">{logoutError}</p>}
        </div>
      </aside>

      <dialog id={navId} ref={drawerRef} className="admin-nav-drawer" aria-labelledby={`${navId}-title`}
        onCancel={(event) => { event.preventDefault(); setOpen(false) }} onClose={() => setOpen(false)}
        onClick={(event) => {
          if (event.target !== event.currentTarget) return
          const rect = event.currentTarget.getBoundingClientRect()
          if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) setOpen(false)
        }}>
        <div className="admin-nav-drawer__header">
          <h2 id={`${navId}-title`}>管理メニュー</h2>
          <button type="button" className="admin-nav-toggle" aria-label="管理メニューを閉じる" autoFocus onClick={() => setOpen(false)}>
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" /></svg>
          </button>
        </div>
        <nav className="admin-drawer-nav" aria-label="管理メニュー" onClick={(event) => { if ((event.target as Element).closest('a')) setOpen(false) }}>
          {NAV_ITEMS.map(item => <a key={item.key} className={item.sub ? 'admin-nav__item admin-nav__item--sub' : 'admin-nav__item'} href={item.href} aria-current={item.key === active ? 'page' : undefined}>{item.label}</a>)}
        </nav>
      </dialog>

      <main className="admin-main">
        <header className="admin-page-header">
          <div className="admin-page-header__title">
            <p className="admin-eyebrow">{eyebrow}</p>
            <h1 className="admin-heading">{title}</h1>
          </div>
          {actions && <div className="admin-page-header__actions">{actions}</div>}
        </header>
        {children}
      </main>
    </div>
  )
}
