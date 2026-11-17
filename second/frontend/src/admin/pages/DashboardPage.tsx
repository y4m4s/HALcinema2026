import { useEffect, useState } from 'react'
import { listMovies } from '../api'
import { AdminLayout } from '../components/AdminLayout'
import { Poster } from '../components/Poster'
import { StatusBadge } from '../components/StatusBadge'
import { SalesTodayCard } from './sales/SalesTodayCard'
import { STATUS_OPTIONS } from '../constants'
import { formatDotDate, formatRelativeTime } from '../format'
import type { AdminMovie } from '../types'
import './DashboardPage.css'
import { TodayOperations } from './TodayOperations'

type LoadState = { kind: 'loading' } | { kind: 'error' } | { kind: 'ready'; movies: AdminMovie[] }

const MENU_ITEMS = [
  { label: '映画情報管理', en: 'MOVIES', href: '/admin/movies' },
  { label: 'スケジュール管理', en: 'SCHEDULES', href: '/admin/schedules' },
  { label: '売上管理', en: 'SALES', href: '/admin/sales' },
  { label: '座席/予約管理', en: 'RESERVATIONS', href: '/admin/reservations' },
]

export function DashboardPage() {
  const [state, setState] = useState<LoadState>({ kind: 'loading' })
  const [reloadKey, setReloadKey] = useState(0)

  useEffect(() => {
    let active = true
    listMovies()
      .then((movies) => active && setState({ kind: 'ready', movies }))
      .catch(() => active && setState({ kind: 'error' }))
    return () => {
      active = false
    }
  }, [reloadKey])

  const retry = () => {
    setState({ kind: 'loading' })
    setReloadKey((key) => key + 1)
  }

  const movies = state.kind === 'ready' ? state.movies : []
  const recent = [...movies].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 4)

  return (
    <AdminLayout
      active="dashboard"
      eyebrow="ADMIN / DASHBOARD"
      title="ダッシュボード"
      actions={
        <>
          <a className="admin-btn admin-btn--secondary" href="/admin/movies">
            映画一覧を見る
          </a>
          <a className="admin-btn admin-btn--primary" href="/admin/movies/new">
            ＋ 新規映画登録
          </a>
        </>
      }
    >
      <TodayOperations />
      <SalesTodayCard />
      {state.kind === 'error' ? (
        <div className="admin-card admin-state" role="alert">
          <p>映画情報を読み込めませんでした。</p>
          <button type="button" className="admin-btn admin-btn--secondary" onClick={retry}>
            再読み込み
          </button>
        </div>
      ) : (
        <>
          <section className="admin-stats" aria-label="映画の件数">
            {STATUS_OPTIONS.map((option) => (
              <div key={option.value} className="admin-card admin-stat">
                <p className="admin-stat__label">
                  <span className={`admin-stat__dot admin-stat__dot--${option.value}`} aria-hidden="true" />
                  <span className="admin-stat__ja">{option.label}</span>
                  <span className="admin-stat__en">{option.en}</span>
                </p>
                <p className="admin-stat__value">
                  {state.kind === 'loading' ? (
                    <span className="admin-skeleton admin-skeleton--num" aria-label="読み込み中" />
                  ) : (
                    <span className="admin-stat__num">{movies.filter((movie) => movie.status === option.value).length}</span>
                  )}
                  <span className="admin-stat__unit">作品</span>
                </p>
              </div>
            ))}
          </section>



          <section className="admin-card admin-recent" aria-labelledby="admin-recent-title">
            <div className="admin-recent__header">
              <h2 id="admin-recent-title" className="admin-recent__title">
                最近更新した映画
              </h2>
              <a className="admin-link" href="/admin/movies">
                すべて見る →
              </a>
            </div>
            {state.kind === 'loading' && <p className="admin-state admin-state--inline">読み込み中…</p>}
            {state.kind === 'ready' && recent.length === 0 && (
              <p className="admin-state admin-state--inline">まだ映画が登録されていません。</p>
            )}
            {recent.length > 0 && (
              <ul className="admin-recent__list">
                {recent.map((movie) => (
                  <li key={movie.id} className="admin-recent__row">
                    <Poster url={movie.posterUrl} title={movie.title} size="sm" />
                    <div className="admin-recent__text">
                      <a className="admin-recent__name" href={`/admin/movies/${movie.id}/edit`}>
                        {movie.title}
                      </a>
                      <p className="admin-recent__date">公開日 {formatDotDate(movie.screeningStartDate)}</p>
                    </div>
                    <StatusBadge status={movie.status} />
                    <p className="admin-recent__time">
                      <time dateTime={movie.updatedAt}>{formatRelativeTime(movie.updatedAt)}</time>
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}

      <section className="admin-card admin-menu" aria-labelledby="admin-menu-title">
        <h2 id="admin-menu-title" className="admin-menu__title">
          管理メニュー
        </h2>
        <ul className="admin-menu__list">
          {MENU_ITEMS.map((item) => (
            <li key={item.href}>
              <a className="admin-menu__item" href={item.href}>
                <span className="admin-menu__ja">{item.label}</span>
                <span className="admin-menu__en">{item.en}</span>
              </a>
            </li>
          ))}
        </ul>
      </section>
    </AdminLayout>
  )
}
