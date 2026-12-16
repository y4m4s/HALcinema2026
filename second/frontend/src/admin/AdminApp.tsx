import './admin.css'
import { AdminAuthBoundary } from './AdminAuthBoundary'
import { useEffect, useRef, useState } from 'react'
import { AdminLayout } from './components/AdminLayout'
import { navigate } from './navigation'
import { DashboardPage } from './pages/DashboardPage'
import { MovieFormPage } from './pages/movies/MovieFormPage'
import { MovieListPage } from './pages/movies/MovieListPage'
import { ReservationsPage } from './pages/reservations/ReservationsPage'
import { SalesPage } from './pages/sales/SalesPage'
import { SchedulesPage } from './pages/schedules/SchedulesPage'
import { AdmissionsPage } from './pages/tickets/AdmissionsPage'
import { TicketsPage } from './pages/tickets/TicketsPage'
import { ScheduleFormPage } from './pages/schedules/ScheduleFormPage'
import { isAdminPath, matchAdminRoute } from './routes'

export default function AdminApp() {
  return <AdminAuthBoundary><AdminPages /></AdminAuthBoundary>
}

function AdminPages() {
  const rootRef = useRef<HTMLDivElement | null>(null)
  const [pathname, setPathname] = useState(() => window.location.pathname)
  const route = matchAdminRoute(pathname)

  useEffect(() => {
    const onPopState = () => setPathname(window.location.pathname)
    window.addEventListener('popstate', onPopState)
    return () => window.removeEventListener('popstate', onPopState)
  }, [])

  // 管理画面内のリンクはページを再読み込みせずに切り替える。
  useEffect(() => {
    const root = rootRef.current
    if (!root) return
    const onClick = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
      const anchor = (event.target as Element | null)?.closest('a[href]') as HTMLAnchorElement | null
      if (!anchor || anchor.target || anchor.hasAttribute('download')) return
      const url = new URL(anchor.href, window.location.href)
      if (url.origin !== window.location.origin || !isAdminPath(url.pathname)) return
      event.preventDefault()
      navigate(`${url.pathname}${url.search}`)
    }
    root.addEventListener('click', onClick)
    return () => root.removeEventListener('click', onClick)
  }, [])

  return (
    <div ref={rootRef}>
      {route.name === 'dashboard' && <DashboardPage />}
      {route.name === 'movies' && <MovieListPage />}
      {route.name === 'movieNew' && <MovieFormPage key="new" mode="new" />}
      {route.name === 'movieEdit' && <MovieFormPage key={route.movieId} mode="edit" movieId={route.movieId} />}
      {route.name === 'schedules' && <SchedulesPage />}
      {route.name === 'scheduleNew' && <ScheduleFormPage key="schedule-new" />}
      {route.name === 'scheduleEdit' && <ScheduleFormPage key={route.scheduleId} scheduleId={route.scheduleId} />}
      {route.name === 'sales' && <SalesPage />}
      {route.name === 'reservations' && <ReservationsPage />}
      {route.name === 'admissions' && <AdmissionsPage />}
      {route.name === 'tickets' && <TicketsPage />}
      {route.name === 'notFound' && (
        <AdminLayout active="dashboard" eyebrow="ADMIN / NOT FOUND" title="ページが見つかりません">
          <div className="admin-card admin-state">
            <p>お探しのページは見つかりませんでした。</p>
            <a className="admin-btn admin-btn--secondary" href="/admin">
              ダッシュボードへ戻る
            </a>
          </div>
        </AdminLayout>
      )}
    </div>
  )
}
