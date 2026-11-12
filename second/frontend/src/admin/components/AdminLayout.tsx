import { useEffect, useRef, type PropsWithChildren, type ReactNode } from 'react'
import '../admin.css'

export type AdminNavKey = 'dashboard' | 'movies' | 'new' | 'schedules' | 'sales' | 'reservations'

// sub: 直前の機能の下に字下げして表示する項目
const NAV_ITEMS: { key: AdminNavKey; label: string; href: string; sub?: boolean }[] = [
  { key: 'dashboard', label: 'ダッシュボード', href: '/admin' },
  { key: 'movies', label: '映画情報管理', href: '/admin/movies' },
  { key: 'new', label: '新規映画登録', href: '/admin/movies/new', sub: true },
  { key: 'schedules', label: 'スケジュール管理', href: '/admin/schedules' },
  { key: 'sales', label: '売上管理', href: '/admin/sales' },
  { key: 'reservations', label: '座席/予約管理', href: '/admin/reservations' },
]

type AdminLayoutProps = PropsWithChildren<{
  active: AdminNavKey
  eyebrow: string
  title: string
  actions?: ReactNode
}>

export function AdminLayout({ active, eyebrow, title, actions, children }: AdminLayoutProps) {
  const navRef = useRef<HTMLElement>(null)
  useEffect(() => {
    if (active !== 'schedules') return
    const alignCurrent = () => {
      if (!window.matchMedia('(max-width: 1024px)').matches) return
      const nav = navRef.current
      const item = nav?.querySelector<HTMLElement>('[aria-current="page"]')
      if (nav && item) nav.scrollLeft = item.offsetLeft - nav.offsetLeft - (nav.clientWidth - item.clientWidth) / 2
    }
    alignCurrent()
    window.addEventListener('resize', alignCurrent)
    return () => window.removeEventListener('resize', alignCurrent)
  }, [active])
  useEffect(() => {
    document.title = `${title}｜HAL CINEMA 管理システム`
    document.body.classList.add('admin-page')
    return () => document.body.classList.remove('admin-page')
  }, [title])

  return (
    <div className={`admin${active === 'schedules' ? ' admin--schedules' : ''}`}>
      <aside className="admin-sidebar">
        <a className="admin-logo" href="/admin">
          <span className="admin-logo__name">HAL CINEMA</span>
          <span className="admin-logo__sub">ADMIN CONSOLE</span>
        </a>
        <nav ref={navRef} className="admin-nav" aria-label="管理メニュー">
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
          <p className="admin-user__name">管理者：HAL 太郎</p>
          {/* 認証は未実装のため、今はサイトのトップへ戻るだけ */}
          <a className="admin-user__logout" href="/">
            ログアウト
          </a>
        </div>
      </aside>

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
