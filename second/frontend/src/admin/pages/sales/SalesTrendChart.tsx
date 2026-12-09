import { useState } from 'react'
import { formatCount, formatDotDate, formatPeriod, formatYen } from '../../format'
import type { SalesInterval, SalesTrends } from '../../salesTypes'
import type { SalesResource } from './useSalesQuery'

type SalesTrendChartProps = {
  from: string
  to: string
  state: SalesResource<SalesTrends>
  interval: SalesInterval
  exportUrl: string
  onIntervalChange: (interval: SalesInterval) => void
  onRetry: () => void
}

const INTERVALS: { value: SalesInterval; label: string }[] = [
  { value: 'day', label: '日別' },
  { value: 'month', label: '月別' },
]

// 月別の軸は棒の真下に「M月」を並べ、先頭と1月だけ年を添える。
function axisLabel(period: string, index: number, interval: SalesInterval) {
  if (interval !== 'month') return formatPeriod(period)
  const month = Number(period.slice(5, 7))
  return index === 0 || month === 1 ? `${period.slice(0, 4)}年${month}月` : `${month}月`
}

// 売上の推移。グラフ（CSSの棒）と表を切り替えられる。追加のライブラリは使わない。
export function SalesTrendChart({ from, to, state, interval, exportUrl, onIntervalChange, onRetry }: SalesTrendChartProps) {
  const [view, setView] = useState<'chart' | 'table'>('chart')
  const points = state.kind === 'ready' ? state.data.points : []
  const total = points.reduce((sum, point) => sum + point.sales, 0)
  const max = Math.max(0, ...points.map((point) => point.sales))
  const peak = points.find((point) => point.sales === max)
  // 月別（最大12本）は全月、日別は混み合わないよう最初・中央・最後だけ軸ラベルを表示する
  const labelIndexes =
    interval === 'month' ? new Set(points.map((_, index) => index)) : new Set([0, Math.floor((points.length - 1) / 2), points.length - 1])

  return (
    <section className="admin-card admin-sales-panel" aria-labelledby="admin-sales-trend-title">
      <div className="admin-sales-panel__header">
        <div className="admin-sales-panel__heading">
          <h2 id="admin-sales-trend-title" className="admin-sales-panel__title">売上の推移</h2>
          <span className="admin-sales-panel__period">
            {interval === 'month' ? '直近12か月' : '期間'}：{formatDotDate(from)}〜{formatDotDate(to)}
          </span>
        </div>
        <div className="admin-sales-panel__tools">
          <div className="admin-filter" role="group" aria-label="集計単位">
            {INTERVALS.map((item) => (
              <button
                key={item.value}
                type="button"
                className="admin-filter__item"
                aria-pressed={interval === item.value}
                onClick={() => onIntervalChange(item.value)}
              >
                {item.label}
              </button>
            ))}
          </div>
          <div className="admin-filter" role="group" aria-label="表示形式">
            <button type="button" className="admin-filter__item" aria-pressed={view === 'chart'} onClick={() => setView('chart')}>
              グラフ
            </button>
            <button type="button" className="admin-filter__item" aria-pressed={view === 'table'} onClick={() => setView('table')}>
              表
            </button>
          </div>
          <a className="admin-btn admin-btn--secondary admin-btn--sm" href={exportUrl} download>
            CSV
          </a>
        </div>
      </div>

      {state.kind === 'loading' && <p className="admin-state admin-state--inline">読み込み中…</p>}
      {state.kind === 'error' && (
        <div className="admin-state admin-state--inline" role="alert">
          <p>{state.message}</p>
          <button type="button" className="admin-btn admin-btn--secondary" onClick={onRetry}>
            再読み込み
          </button>
        </div>
      )}
      {state.kind === 'ready' && total === 0 && <p className="admin-state admin-state--inline">この期間の売上はありません。</p>}

      {state.kind === 'ready' && total > 0 && view === 'chart' && (
        <figure className="admin-sales-chart">
          <div className="admin-sales-chart__scale" aria-hidden="true">
            <span>{formatYen(max)}</span>
            <span>{formatYen(Math.round(max / 2))}</span>
            <span>¥0</span>
          </div>
          <div className={`admin-sales-chart__plot ${interval === 'month' ? 'admin-sales-chart__plot--month' : ''}`}>
            <div
              className="admin-sales-chart__bars"
              role="img"
              aria-label={`${points.length}${interval === 'day' ? '日' : 'か月'}分の売上推移。合計${formatYen(total)}、最高は${peak ? formatPeriod(peak.period) : ''}の${formatYen(max)}。`}
            >
              {points.map((point) => (
                <span
                  key={point.period}
                  className="admin-sales-chart__bar"
                  style={{ height: `${max > 0 ? (point.sales / max) * 100 : 0}%` }}
                  title={`${formatPeriod(point.period)}：${formatYen(point.sales)}（${formatCount(point.tickets)}枚）`}
                />
              ))}
            </div>
            <div className={`admin-sales-chart__axis ${interval === 'month' ? 'admin-sales-chart__axis--each' : ''}`} aria-hidden="true">
              {points.map((point, index) => (
                <span key={point.period}>{labelIndexes.has(index) ? axisLabel(point.period, index, interval) : ''}</span>
              ))}
            </div>
          </div>
          <figcaption className="admin-visually-hidden">売上の推移グラフ。数値は「表」で確認できます。</figcaption>
        </figure>
      )}

      {state.kind === 'ready' && total > 0 && view === 'table' && (
        <div className="admin-sales-table-scroll admin-sales-table-scroll--tall">
          <table className="admin-table admin-table--data">
            <caption className="admin-visually-hidden">売上の推移</caption>
            <thead>
              <tr>
                <th scope="col">{interval === 'day' ? '日付' : '月'}</th>
                <th scope="col" className="admin-table__num">売上</th>
                <th scope="col" className="admin-table__num">販売枚数</th>
                <th scope="col" className="admin-table__num">予約件数</th>
              </tr>
            </thead>
            <tbody>
              {points.map((point) => (
                <tr key={point.period}>
                  <th scope="row" className="admin-table__mono">{formatPeriod(point.period)}</th>
                  <td className="admin-table__num">{formatYen(point.sales)}</td>
                  <td className="admin-table__num">{formatCount(point.tickets)}</td>
                  <td className="admin-table__num">{formatCount(point.reservations)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}
