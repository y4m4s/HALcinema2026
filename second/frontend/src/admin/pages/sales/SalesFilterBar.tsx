import { useState } from 'react'
import { daysBetween, formatDotDate } from '../../format'
import type { SalesBasis, SalesQuery } from '../../salesTypes'
import type { AdminMovie } from '../../types'
import { MoviePickerDialog } from './MoviePickerDialog'
import { SalesDateRange } from './SalesDateRange'
import { SALES_PRESETS, activePreset, presetRange } from './useSalesQuery'

type SalesFilterBarProps = {
  query: SalesQuery
  movies: AdminMovie[] | null
  moviesFailed: boolean
  scheduleLabel: string
  onChange: (patch: Partial<SalesQuery>) => void
}

const BASIS_OPTIONS: { value: SalesBasis; label: string; hint: string }[] = [
  { value: 'purchase', label: '購入日', hint: '支払いが完了した日で集計します' },
  { value: 'screening', label: '上映日', hint: '上映する日で集計します（興行実績の確認用）' },
]

export function SalesFilterBar({ query, movies, moviesFailed, scheduleLabel, onChange }: SalesFilterBarProps) {
  const [pickerOpen, setPickerOpen] = useState(false)
  const preset = activePreset(query)
  const movieTitle = movies?.find((movie) => movie.id === query.movieId)?.title ?? query.movieId
  const basisHint = BASIS_OPTIONS.find((option) => option.value === query.basis)?.hint

  return (
    <section className="admin-card admin-sales-filters" aria-label="集計条件">
      {/* 期間・集計基準・映画を項目名付きの3列で並べ、枠の幅いっぱいに配置する */}
      <div className="admin-sales-filters__grid">
        <div className="admin-sales-field admin-sales-field--period">
          <span className="admin-sales-field__label" id="admin-sales-period-label">
            期間
          </span>
          <div className="admin-sales-field__period" role="group" aria-labelledby="admin-sales-period-label">
            <div className="admin-filter admin-filter--fill" role="group" aria-label="期間をすばやく選ぶ">
              {SALES_PRESETS.map((item) => (
                <button
                  key={item.value}
                  type="button"
                  className="admin-filter__item"
                  aria-pressed={preset === item.value}
                  onClick={() => onChange(presetRange(item.value))}
                >
                  {item.label}
                </button>
              ))}
            </div>
            {/* 期間が外から変わったら入力中の下書きを捨てる */}
            <SalesDateRange key={`${query.from}_${query.to}`} from={query.from} to={query.to} onApply={onChange} />
          </div>
        </div>

        <div className="admin-sales-field">
          <span className="admin-sales-field__label" id="admin-sales-basis-label">
            集計基準
          </span>
          <div className="admin-filter admin-filter--fill" role="group" aria-labelledby="admin-sales-basis-label">
            {BASIS_OPTIONS.map((option) => (
              <button
                key={option.value}
                type="button"
                className="admin-filter__item"
                aria-pressed={query.basis === option.value}
                onClick={() => onChange({ basis: option.value })}
              >
                {option.label}
              </button>
            ))}
          </div>
          <p className="admin-sales-field__hint">{basisHint}</p>
        </div>

        <div className="admin-sales-field">
          <span className="admin-sales-field__label" id="admin-sales-movie-label">
            映画
          </span>
          {/* 作品数が増えても選びやすいよう、プルダウンではなく検索付きのモーダルで選ぶ */}
          <button
            type="button"
            className="admin-input admin-genre-trigger admin-sales-filters__movie"
            aria-labelledby="admin-sales-movie-label admin-sales-movie-value"
            aria-haspopup="dialog"
            onClick={() => setPickerOpen(true)}
          >
            <span id="admin-sales-movie-value" className={`admin-genre-trigger__value ${query.movieId ? '' : 'is-placeholder'}`}>
              {query.movieId ? movieTitle : 'すべての映画'}
            </span>
            <span className="admin-genre-trigger__action" aria-hidden="true">
              {query.movieId ? '変更' : '選ぶ'}
            </span>
          </button>
        </div>
      </div>

      {pickerOpen && (
        <MoviePickerDialog
          movies={movies}
          failed={moviesFailed}
          selectedId={query.movieId}
          onClose={() => setPickerOpen(false)}
          onSelect={(movieId) => {
            setPickerOpen(false)
            if (movieId !== query.movieId) onChange({ movieId, scheduleId: '' })
          }}
        />
      )}

      {(query.movieId || query.scheduleId) && (
        <div className="admin-sales-chips" aria-label="適用中の絞り込み">
          {query.movieId && (
            <span className="admin-sales-chip">
              映画：{movieTitle}
              <button
                type="button"
                className="admin-sales-chip__remove"
                aria-label={`映画「${movieTitle}」の絞り込みを解除`}
                onClick={() => onChange({ movieId: '', scheduleId: '' })}
              >
                ×
              </button>
            </span>
          )}
          {query.scheduleId && (
            <span className="admin-sales-chip">
              上映回：{scheduleLabel}
              <button
                type="button"
                className="admin-sales-chip__remove"
                aria-label="上映回の絞り込みを解除"
                onClick={() => onChange({ scheduleId: '' })}
              >
                ×
              </button>
            </span>
          )}
          <button type="button" className="admin-link admin-sales-chips__clear" onClick={() => onChange({ movieId: '', scheduleId: '' })}>
            絞り込みをすべて解除
          </button>
        </div>
      )}

      <p className="admin-sales-note admin-sales-filters__summary">
        {formatDotDate(query.from)}〜{formatDotDate(query.to)}（{daysBetween(query.from, query.to)}日間）／
        {query.basis === 'purchase' ? '購入日' : '上映日'}基準
        <br />
        売上はクレジットカード・QR決済の支払い済み金額です。コンビニ払いは入金確定の機能がないため含みません。
      </p>
    </section>
  )
}
