import { useEffect, useState } from 'react'
import { listMovies } from '../../api'
import { AdminLayout } from '../../components/AdminLayout'
import { Poster } from '../../components/Poster'
import { StatusBadge } from '../../components/StatusBadge'
import { PAGE_SIZE, STATUS_OPTIONS } from '../../constants'
import { formatDotDate } from '../../format'
import { takeFlashMessage } from '../../navigation'
import type { AdminMovie, MovieStatus } from '../../types'
import { useMovieDeletion } from '../../useMovieDeletion'
import './movies.css'

type LoadState = { kind: 'loading' } | { kind: 'error' } | { kind: 'ready'; movies: AdminMovie[] }
type Filter = 'all' | MovieStatus

const FILTERS: { value: Filter; label: string }[] = [
  { value: 'all', label: 'すべて' },
  ...STATUS_OPTIONS.map((option) => ({ value: option.value, label: option.label })),
]

export function MovieListPage() {
  const [state, setState] = useState<LoadState>({ kind: 'loading' })
  const [reloadKey, setReloadKey] = useState(0)
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<Filter>('all')
  const [page, setPage] = useState(1)
  const [message, setMessage] = useState(() => takeFlashMessage())

  useEffect(() => {
    let active = true
    listMovies()
      .then((movies) => active && setState({ kind: 'ready', movies }))
      .catch(() => active && setState({ kind: 'error' }))
    return () => {
      active = false
    }
  }, [reloadKey])

  const deletion = useMovieDeletion((movie) => {
    setMessage(`「${movie.title}」を削除しました`)
    setState((prev) => (prev.kind === 'ready' ? { kind: 'ready', movies: prev.movies.filter((m) => m.id !== movie.id) } : prev))
  })

  const retry = () => {
    setState({ kind: 'loading' })
    setReloadKey((key) => key + 1)
  }

  const movies = state.kind === 'ready' ? state.movies : []
  const keyword = query.trim().toLowerCase()
  const searched = keyword
    ? movies.filter((movie) => movie.title.toLowerCase().includes(keyword) || movie.titleEn.toLowerCase().includes(keyword))
    : movies
  const countOf = (value: Filter) => (value === 'all' ? searched.length : searched.filter((m) => m.status === value).length)
  const filtered = filter === 'all' ? searched : searched.filter((movie) => movie.status === filter)

  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE))
  const currentPage = Math.min(page, pageCount)
  const start = (currentPage - 1) * PAGE_SIZE
  const visible = filtered.slice(start, start + PAGE_SIZE)

  return (
    <AdminLayout
      active="movies"
      eyebrow="ADMIN / MOVIES"
      title="映画情報管理"
      actions={
        <a className="admin-btn admin-btn--primary" href="/admin/movies/new">
          ＋ 映画を追加
        </a>
      }
    >
      {deletion.error ? (
        <p className="admin-alert admin-alert--error" role="alert">
          {deletion.error}
        </p>
      ) : (
        message && (
          <p className="admin-alert admin-alert--success" role="status">
            {message}
          </p>
        )
      )}

      <div className="admin-toolbar">
        <label className="admin-search">
          <span className="admin-search__icon" aria-hidden="true" />
          <span className="admin-visually-hidden">映画を検索</span>
          <input
            type="search"
            value={query}
            placeholder="タイトル・英題で検索"
            onChange={(event) => {
              setQuery(event.target.value)
              setPage(1)
            }}
          />
        </label>
        <div className="admin-filter" role="group" aria-label="状態で絞り込み">
          {FILTERS.map((item) => (
            <button
              key={item.value}
              type="button"
              className="admin-filter__item"
              aria-pressed={filter === item.value}
              onClick={() => {
                setFilter(item.value)
                setPage(1)
              }}
            >
              {item.label}
              <span className="admin-filter__count">{countOf(item.value)}</span>
            </button>
          ))}
        </div>
      </div>

      <div className="admin-card admin-table-wrap">
        {state.kind === 'loading' && <p className="admin-state">読み込み中…</p>}
        {state.kind === 'error' && (
          <div className="admin-state" role="alert">
            <p>映画情報を読み込めませんでした。</p>
            <button type="button" className="admin-btn admin-btn--secondary" onClick={retry}>
              再読み込み
            </button>
          </div>
        )}
        {state.kind === 'ready' && filtered.length === 0 && (
          <div className="admin-state">
            {movies.length === 0 ? (
              <>
                <p>まだ映画が登録されていません。</p>
                <a className="admin-btn admin-btn--primary" href="/admin/movies/new">
                  ＋ 映画を追加
                </a>
              </>
            ) : (
              <p>条件に一致する映画はありません。</p>
            )}
          </div>
        )}
        {visible.length > 0 && (
          <table className="admin-table">
            <thead>
              <tr>
                <th scope="col" className="admin-table__poster">ポスター</th>
                <th scope="col">タイトル</th>
                <th scope="col" className="admin-table__date">公開日</th>
                <th scope="col" className="admin-table__duration">上映時間</th>
                <th scope="col" className="admin-table__status">状態</th>
                <th scope="col" className="admin-table__actions">操作</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((movie) => (
                <tr key={movie.id}>
                  <td className="admin-table__poster">
                    <Poster url={movie.posterUrl} title={movie.title} size="md" />
                  </td>
                  <td className="admin-table__title">
                    <p className="admin-table__name">{movie.title}</p>
                    {movie.titleEn && <p className="admin-table__en">{movie.titleEn}</p>}
                  </td>
                  <td className="admin-table__date" data-label="公開日">
                    {formatDotDate(movie.screeningStartDate)}
                  </td>
                  <td className="admin-table__duration" data-label="上映時間">
                    {movie.durationMin}分
                  </td>
                  <td className="admin-table__status">
                    <StatusBadge status={movie.status} />
                  </td>
                  <td className="admin-table__actions">
                    <a
                      className="admin-btn admin-btn--secondary admin-btn--sm"
                      href={`/admin/movies/${movie.id}/edit`}
                      aria-label={`${movie.title}を編集`}
                    >
                      編集
                    </a>
                    <button
                      type="button"
                      className="admin-btn admin-btn--danger admin-btn--sm"
                      onClick={() => deletion.remove(movie)}
                      disabled={Boolean(deletion.deletingId)}
                      aria-label={`${movie.title}を削除`}
                    >
                      {deletion.deletingId === movie.id ? '削除中…' : '削除'}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {filtered.length > 0 && (
        <nav className="admin-pagination" aria-label="ページ送り">
          <p className="admin-pagination__summary">
            全{filtered.length}件中 {start + 1}〜{start + visible.length}件を表示
          </p>
          <div className="admin-pagination__pages">
            <button
              type="button"
              className="admin-page-btn"
              onClick={() => setPage(currentPage - 1)}
              disabled={currentPage === 1}
              aria-label="前のページ"
            >
              ‹
            </button>
            {Array.from({ length: pageCount }, (_, index) => index + 1).map((number) => (
              <button
                key={number}
                type="button"
                className="admin-page-btn"
                onClick={() => setPage(number)}
                aria-current={number === currentPage ? 'page' : undefined}
                aria-label={`${number}ページ目`}
              >
                {number}
              </button>
            ))}
            <button
              type="button"
              className="admin-page-btn"
              onClick={() => setPage(currentPage + 1)}
              disabled={currentPage === pageCount}
              aria-label="次のページ"
            >
              ›
            </button>
          </div>
        </nav>
      )}
    </AdminLayout>
  )
}
