import { useEffect, useRef, useState } from 'react'
import { Poster } from '../../components/Poster'
import { StatusBadge } from '../../components/StatusBadge'
import { STATUS_OPTIONS } from '../../constants'
import type { AdminMovie, MovieStatus } from '../../types'

type MoviePickerDialogProps = {
  movies: AdminMovie[] | null
  failed: boolean
  selectedId: string
  onClose: () => void
  onSelect: (movieId: string) => void
}

type StatusFilter = 'all' | MovieStatus

const STATUS_ORDER: Record<MovieStatus, number> = { now: 0, coming: 1, ended: 2 }

// 売上の絞り込みに使う映画を選ぶ。作品数が増えても探せるよう、検索と上映状態で絞り込める。
// 選んだ時点で反映して閉じる（1つだけ選ぶため「決定」ボタンは置かない）。
export function MoviePickerDialog({ movies, failed, selectedId, onClose, onSelect }: MoviePickerDialogProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null)
  const [keyword, setKeyword] = useState('')
  const [status, setStatus] = useState<StatusFilter>('all')

  useEffect(() => {
    const dialog = dialogRef.current
    if (dialog && !dialog.open) dialog.showModal()
  }, [])

  const word = keyword.trim().toLowerCase()
  const list = (movies ?? [])
    .filter((movie) => status === 'all' || movie.status === status)
    .filter((movie) => !word || movie.title.toLowerCase().includes(word) || movie.titleEn.toLowerCase().includes(word))
    .sort((a, b) => STATUS_ORDER[a.status] - STATUS_ORDER[b.status] || a.title.localeCompare(b.title, 'ja'))
  const countOf = (value: StatusFilter) => (movies ?? []).filter((movie) => value === 'all' || movie.status === value).length

  return (
    <dialog
      ref={dialogRef}
      className="admin-dialog admin-dialog--wide"
      aria-labelledby="admin-movie-picker-title"
      onCancel={(event) => {
        event.preventDefault()
        onClose()
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <div className="admin-dialog__body">
        <h2 id="admin-movie-picker-title" className="admin-dialog__title">
          映画で絞り込む
        </h2>
        <p className="admin-dialog__hint">選んだ映画の売上だけを集計します</p>

        <div className="admin-movie-picker__tools">
          <label className="admin-search admin-movie-picker__search">
            <span className="admin-search__icon" aria-hidden="true" />
            <span className="admin-visually-hidden">タイトルで検索</span>
            <input
              type="search"
              value={keyword}
              placeholder="タイトル・英題で検索"
              autoFocus
              onChange={(event) => setKeyword(event.target.value)}
            />
          </label>
          <div className="admin-filter admin-movie-picker__filter" role="group" aria-label="上映状態で絞り込み">
            {[{ value: 'all' as const, label: 'すべて' }, ...STATUS_OPTIONS].map((option) => (
              <button
                key={option.value}
                type="button"
                className="admin-filter__item"
                aria-pressed={status === option.value}
                onClick={() => setStatus(option.value)}
              >
                {option.label}
                <span className="admin-filter__count">{countOf(option.value)}</span>
              </button>
            ))}
          </div>
        </div>

        <div className="admin-movie-picker__list" role="group" aria-label="映画の一覧">
          <button
            type="button"
            className="admin-movie-picker__item admin-movie-picker__item--all"
            aria-pressed={selectedId === ''}
            onClick={() => onSelect('')}
          >
            <span className="admin-movie-picker__name">すべての映画</span>
            <span className="admin-movie-picker__sub">絞り込まない</span>
          </button>

          {movies === null && !failed && <p className="admin-state admin-state--inline">読み込み中…</p>}
          {failed && (
            <p className="admin-state admin-state--inline" role="alert">
              映画の一覧を読み込めませんでした。時間をおいて開き直してください。
            </p>
          )}
          {movies !== null && list.length === 0 && (
            <p className="admin-state admin-state--inline">
              {movies.length === 0 ? 'まだ映画が登録されていません。' : '条件に一致する映画はありません。'}
            </p>
          )}
          {list.map((movie) => (
            <button
              key={movie.id}
              type="button"
              className="admin-movie-picker__item"
              aria-pressed={selectedId === movie.id}
              onClick={() => onSelect(movie.id)}
            >
              <span aria-hidden="true">
                <Poster url={movie.posterUrl} title={movie.title} size="sm" />
              </span>
              <span className="admin-movie-picker__text">
                <span className="admin-movie-picker__name">{movie.title}</span>
                {movie.titleEn && <span className="admin-movie-picker__sub">{movie.titleEn}</span>}
              </span>
              <StatusBadge status={movie.status} />
            </button>
          ))}
        </div>

        <div className="admin-dialog__footer">
          <p className="admin-dialog__count" aria-live="polite">
            {movies ? `${list.length}件表示` : ''}
          </p>
          <div className="admin-dialog__actions">
            <button type="button" className="admin-btn admin-btn--secondary" onClick={onClose}>
              キャンセル
            </button>
          </div>
        </div>
      </div>
    </dialog>
  )
}
