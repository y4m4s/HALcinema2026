import { useEffect, useState } from 'react'
import { listMovies } from '../api/movies'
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
            映画一覧
          </a>
          <a className="admin-btn admin-btn--primary" href="/admin/movies/new">
            映画を登録
          </a>
        </>
      }
    >
      <TodayOperations />
      <div className="dashboard-overview">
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
            {STATUS_OPTIONS.map((option) => (
              <section key={option.value} className="admin-card admin-stat" aria-label={`${option.label}の映画件数`}>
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
              </section>
            ))}



          <section className="admin-card admin-recent" aria-labelledby="admin-recent-title">
            <div className="admin-recent__header">
              <h2 id="admin-recent-title" className="admin-recent__title">
                最近更新した映画
              </h2>
              <a className="admin-btn admin-btn--secondary admin-btn--sm" href="/admin/movies">
                映画一覧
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
      </div>
    </AdminLayout>
  )
}
