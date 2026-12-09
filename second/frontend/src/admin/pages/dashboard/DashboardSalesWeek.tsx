import { useMemo } from 'react'
import { getSalesTrends } from '../../api/sales'
import { addDays, formatYen } from '../../format'
import type { SalesFilterQuery, SalesInterval } from '../../salesTypes'
import { useSalesResource } from '../sales/useSalesQuery'
import { niceTicks } from './chartScale'

const DAYS = 7

const loadTrends = (filter: SalesFilterQuery & { interval: SalesInterval }, signal: AbortSignal) => getSalesTrends(filter, signal)

// 直近7日間（今日を含む）の売上の推移。詳しい分析は売上管理へ。
export function DashboardSalesWeek({ date }: { date: string }) {
  const args = useMemo(
    () => ({ from: addDays(date, -(DAYS - 1)), to: date, basis: 'purchase' as const, movieId: '', scheduleId: '', interval: 'day' as const }),
    [date],
  )
  const { state, retry } = useSalesResource(loadTrends, args)
  const points = state.kind === 'ready' ? state.data.points : []
  const total = points.reduce((sum, point) => sum + point.sales, 0)
  const max = Math.max(0, ...points.map((point) => point.sales))
  // 縦軸はきりのよい値で区切り、棒の高さは目盛りの最大値に対する割合で描く
  const ticks = niceTicks(max)
  const top = ticks.at(-1) ?? 0
  const ratio = (value: number) => (top > 0 ? (value / top) * 100 : 0)

  return (
    <section className="admin-card dashboard-panel" aria-labelledby="dashboard-week-title">
      <div className="dashboard-panel__header">
        <h2 id="dashboard-week-title" className="dashboard-panel__title">
          直近7日間の売上
        </h2>
        <a className="admin-btn admin-btn--secondary admin-btn--sm" href={`/admin/sales?from=${args.from}&to=${args.to}`}>
          売上管理
        </a>
      </div>
      {state.kind === 'loading' && <p className="dashboard-panel__note" role="status">読み込み中…</p>}
      {state.kind === 'error' && (
        <p className="dashboard-panel__note" role="alert">
          売上を読み込めませんでした。
          <button type="button" className="admin-link" onClick={retry}>
            再読み込み
          </button>
        </p>
      )}
      {state.kind === 'ready' && (
        <>
          <p className="dashboard-week__total">
            合計 <strong>{formatYen(total)}</strong>
          </p>
          <div className="dashboard-week" role="img" aria-label={`直近7日間の売上。合計${formatYen(total)}。`}>
            {/* 縦軸：売上金額の目盛り */}
            <div className="dashboard-week__y" aria-hidden="true">
              {ticks.map((tick) => (
                <span key={tick} style={{ bottom: `${ratio(tick)}%` }}>
                  {formatYen(tick)}
                </span>
              ))}
            </div>
            <div className="dashboard-week__plot">
              {ticks.map((tick) => (
                <span key={tick} className="dashboard-week__grid" style={{ bottom: `${ratio(tick)}%` }} aria-hidden="true" />
              ))}
              {points.map((point) => (
                <div key={point.period} className={`dashboard-week__col ${point.period === date ? 'is-today' : ''}`}>
                  <span
                    className="dashboard-week__bar"
                    style={{ height: `${ratio(point.sales)}%` }}
                    title={`${point.period.replaceAll('-', '/')}：${formatYen(point.sales)}`}
                  />
                </div>
              ))}
            </div>
            {/* 横軸：日付 */}
            <div className="dashboard-week__x" aria-hidden="true">
              {points.map((point) => (
                <span key={point.period} className={point.period === date ? 'is-today' : undefined}>
                  {Number(point.period.slice(5, 7))}/{Number(point.period.slice(8, 10))}
                </span>
              ))}
            </div>
          </div>
        </>
      )}
    </section>
  )
}
