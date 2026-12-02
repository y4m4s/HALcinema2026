import { useMemo } from 'react'
import { formatCount, formatYen, todayJst } from '../../format'
import { getSalesSummary } from '../../api/sales'
import type { SalesFilterQuery } from '../../salesTypes'
import { useSalesResource } from './useSalesQuery'
import './SalesTodayCard.css'

const loadSummary = (filter: SalesFilterQuery, signal: AbortSignal) => getSalesSummary(filter, signal)

// ダッシュボード用の「今日の売上」（購入日基準・日本時間）。
export function SalesTodayCard() {
  const filter = useMemo<SalesFilterQuery>(() => {
    const today = todayJst()
    return { from: today, to: today, basis: 'purchase', movieId: '', scheduleId: '' }
  }, [])
  const { state, retry } = useSalesResource(loadSummary, filter)

  return (
    <section className="admin-card admin-sales-today" aria-labelledby="admin-sales-today-title">
      <div className="admin-sales-today__header">
        <h2 id="admin-sales-today-title" className="admin-recent__title">
          今日の売上
        </h2>
        <a className="admin-btn admin-btn--secondary admin-btn--sm" href={`/admin/sales?from=${filter.from}&to=${filter.to}`}>
          売上管理
        </a>
      </div>
      {state.kind === 'loading' && <span className="admin-skeleton admin-skeleton--wide" aria-label="読み込み中" />}
      {state.kind === 'error' && (
        <p className="admin-sales-today__error" role="alert">
          売上を読み込めませんでした。
          <button type="button" className="admin-link" onClick={retry}>
            再読み込み
          </button>
        </p>
      )}
      {state.kind === 'ready' && (
        <div className="admin-sales-today__value">
          <p className="admin-sales-today__amount">{formatYen(state.data.current.sales)}</p>
          <p className="admin-sales-today__details">{formatCount(state.data.current.tickets)}枚 · {formatCount(state.data.current.reservations)}件</p>
          <p className="admin-sales-today__previous">前日 {formatYen(state.data.previous.sales)}</p>
        </div>
      )}
    </section>
  )
}
