import { useState } from 'react'
import { addDays } from '../../format'
import type { SalesTrends } from '../../salesTypes'
import type { SalesResource } from '../sales/useSalesQuery'
import { metricValue, growth, type Metric } from '../sales/comparison'
import { niceTicks } from './chartScale'

export function DashboardSalesWeek({ date, state, retry }: { date: string; state: SalesResource<SalesTrends>; retry: () => void }) {
  const [metric, setMetric] = useState<Metric>('sales')
  const format = (value: number) => metricValue(value, metric)
  const label = metric === 'sales' ? '売上' : '販売枚数'
  const points = state.kind === 'ready' ? state.data.points : []
  const total = points.reduce((sum, point) => sum + point[metric], 0)
  const max = Math.max(0, ...points.map((point) => point[metric]))
  // 縦軸はきりのよい値で区切り、棒の高さは目盛りの最大値に対する割合で描く
  const ticks = niceTicks(max).filter(tick => metric === 'sales' || Number.isInteger(tick))
  const top = Math.max(max, ticks.at(-1) ?? 0)
  const ratio = (value: number) => (top > 0 ? (value / top) * 100 : 0)

  return (
    <section className="admin-card dashboard-panel" aria-labelledby="dashboard-week-title">
      <div className="dashboard-panel__header">
        <h2 id="dashboard-week-title" className="dashboard-panel__title">
          直近7日間
        </h2>
        <a className="admin-btn admin-btn--secondary admin-btn--sm" href={`/admin/sales?from=${addDays(date, -6)}&to=${date}`}>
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
          <div className="admin-filter" role="group" aria-label="推移の指標">
            <button className="admin-filter__item" aria-pressed={metric === 'sales'} onClick={() => setMetric('sales')}>売上</button>
            <button className="admin-filter__item" aria-pressed={metric === 'tickets'} onClick={() => setMetric('tickets')}>販売枚数</button>
          </div>
          <p className="dashboard-week__total">
            合計 <strong>{format(total)}</strong>
          </p>
          <div className="dashboard-week" role="img" aria-label={`直近7日間の${label}。合計${format(total)}。`}>
            {/* 縦軸：売上金額の目盛り */}
            <div className="dashboard-week__y" aria-hidden="true">
              {ticks.map((tick) => (
                <span key={tick} style={{ bottom: `${ratio(tick)}%` }}>
                  {format(tick)}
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
                    style={{ height: `${ratio(point[metric])}%` }}
                    title={`${point.period.replaceAll('-', '/')}：${format(point[metric])}（先週同曜日比 ${growth(point[metric], point.previous[metric])}）`}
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
