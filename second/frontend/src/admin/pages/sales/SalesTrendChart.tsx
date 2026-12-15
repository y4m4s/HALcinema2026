import { metricValue, growth, difference, type Metric } from './comparison'
import { useState } from 'react'
import { formatCount, formatDotDate, formatPeriod, formatYen, weekdayOf } from '../../format'
import type { SalesInterval, SalesTrends, SalesTrendPoint } from '../../salesTypes'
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

// 日別でこの本数以下なら、全部の棒の真下に日付を並べる（今日・今週など）
const EACH_LABEL_MAX_DAYS = 14
// 全部の棒にラベルを付けるとき、1本あたりに確保する幅（px）。狭い画面では横スクロールにする
const EACH_LABEL_WIDTH = { day: 56, month: 60 } as const
const WEEKDAYS = ['日', '月', '火', '水', '木', '金', '土']

// 棒の真下に置く軸ラベル。月別は「M月」（先頭と1月だけ年を添える）、日別は「M/D(曜)」。
function eachLabel(period: string, index: number, interval: SalesInterval) {
  const month = Number(period.slice(5, 7))
  if (interval === 'month') return index === 0 || month === 1 ? `${period.slice(0, 4)}年${month}月` : `${month}月`
  return `${month}/${Number(period.slice(8, 10))}(${WEEKDAYS[weekdayOf(period)]})`
}

// 見出しの期間。月別は月までで表す。
function periodLabel(from: string, to: string, interval: SalesInterval) {
  if (interval === 'month') return `${formatPeriod(from.slice(0, 7))}〜${formatPeriod(to.slice(0, 7))}`
  return `${formatDotDate(from)}〜${formatDotDate(to)}`
}

// 売上の推移。グラフ（CSSの棒）と表を切り替えられる。追加のライブラリは使わない。
export function SalesTrendChart({ from, to, state, interval, exportUrl, onIntervalChange, onRetry }: SalesTrendChartProps) {
  const [view, setView] = useState<'chart' | 'table'>('chart')
  const points = state.kind === 'ready' ? state.data.points : []
  const [metric, setMetric] = useState<Metric>('sales')
  const [year, setYear] = useState(false)
  const monthly = interval === 'month'
  const comparison = monthly ? (year ? '前年同月' : '前月') : '先週同曜日'
  const label = metric === 'sales' ? '売上' : '販売枚数'
  const format = (value: number) => metricValue(value, metric)
  const base = (point: SalesTrendPoint) => monthly && year && point.lastYear ? point.lastYear : point.previous
  const total = points.reduce((sum, point) => sum + point[metric], 0)
  const largest = Math.max(0, ...points.flatMap(p => [p[metric], base(p)[metric]]))
  const max = largest + largest % 2
  const ranked = points.filter(p => state.kind === 'ready' && p.period <= state.data.generatedAt.slice(0, p.period.length))
    .sort((a, b) => a[metric] - b[metric])
  const low = ranked[0]
  const peak = ranked.at(-1)
  function tooltip(p: SalesTrendPoint) {
    const current = p[metric]
    const previous = base(p)[metric]
    return `${formatPeriod(p.period)}  ${format(current)}
${comparison}  ${format(previous)}
増減  ${difference(current, previous, metric)}（${growth(current, previous)}）`
  }
  function change(p: SalesTrendPoint, key: Metric) {
    const current = p[key]
    const previous = base(p)[key]
    return <td className="admin-table__num" data-change={Math.sign(current - previous)}>
      {difference(current, previous, key)}（{growth(current, previous)}）
    </td>
  }
  // 月別（最大12本）と短い日別は全部の棒に、長い日別は混み合わないよう最初・中央・最後だけ軸ラベルを付ける
  const labelEach = interval === 'month' || points.length <= EACH_LABEL_MAX_DAYS
  const labelIndexes = new Set([0, Math.floor((points.length - 1) / 2), points.length - 1])
  const plotStyle = labelEach ? { minWidth: `${points.length * EACH_LABEL_WIDTH[interval]}px` } : undefined

  return (
    <section className="admin-card admin-sales-panel" aria-labelledby="admin-sales-trend-title">
      <div className="admin-sales-panel__header">
        <div className="admin-sales-panel__heading">
          <h2 id="admin-sales-trend-title" className="admin-sales-panel__title">{label}の推移</h2>
          <span className="admin-sales-panel__period">
            期間：{periodLabel(from, to, interval)}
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

      <div className="sales-comparison">
        <div className="admin-filter" role="group" aria-label="推移の指標">
          <button className="admin-filter__item" aria-pressed={metric === 'sales'} onClick={() => setMetric('sales')}>売上</button>
          <button className="admin-filter__item" aria-pressed={metric === 'tickets'} onClick={() => setMetric('tickets')}>販売枚数</button>
        </div>
        {monthly && <div className="admin-filter" role="group" aria-label="比較対象">
          <button className="admin-filter__item" aria-pressed={!year} onClick={() => setYear(false)}>前月比</button>
          <button className="admin-filter__item" aria-pressed={year} onClick={() => setYear(true)}>前年同月比</button>
        </div>}
        {view === 'chart' && <span className="sales-comparison__legend">対象期間 <span>{comparison}</span></span>}
        {state.kind === 'ready' && state.data.basis === 'purchase' && from <= state.data.generatedAt.slice(0, 10) && to >= state.data.generatedAt.slice(0, 10) &&
          <span>{monthly ? '当月' : '本日'}は同時刻までの実績で比較</span>}
      </div>
      {monthly && low && peak && peak[metric] > 0 && <div className="sales-comparison">
        <span>最高月 {formatPeriod(peak.period)} <strong>{format(peak[metric])}</strong></span>
        <span>最低月 {formatPeriod(low.period)} <strong>{format(low[metric])}</strong></span>
      </div>}
      {state.kind === 'loading' && <p className="admin-state admin-state--inline">読み込み中…</p>}
      {state.kind === 'error' && (
        <div className="admin-state admin-state--inline" role="alert">
          <p>{state.message}</p>
          <button type="button" className="admin-btn admin-btn--secondary" onClick={onRetry}>
            再読み込み
          </button>
        </div>
      )}
      {state.kind === 'ready' && max === 0 && <p className="admin-state admin-state--inline">対象期間と比較期間に{label}はありません。</p>}

      {state.kind === 'ready' && max > 0 && view === 'chart' && (
        <figure className="admin-sales-chart">
          <div className="admin-sales-chart__scale" aria-hidden="true">
            <span>{format(max)}</span>
            <span>{format(Math.round(max / 2))}</span>
            <span>{format(0)}</span>
          </div>
          <div className="admin-sales-chart__plot">
            <div
              className="admin-sales-chart__bars"
              style={plotStyle}
              role="img"
              aria-label={`${points.length}${interval === 'day' ? '日' : 'か月'}分の${label}推移。合計${format(total)}、${comparison}と比較。`}
            >
              {/* 1本ずつ等幅の列を割り当て、棒は列の中央に上限幅で置く。本数が少なくても棒どうしの間隔が空く */}
              {points.map((point) => (
                <span key={point.period} className="admin-sales-chart__col" title={tooltip(point)}>
                  <span className="admin-sales-chart__bar" style={{ height: `${point[metric] / max * 100}%` }} />
                  <span className="admin-sales-chart__bar is-base" style={{ height: `${base(point)[metric] / max * 100}%` }} />
                </span>
              ))}
            </div>
            <div
              className={`admin-sales-chart__axis ${labelEach ? 'admin-sales-chart__axis--each' : ''}`}
              style={plotStyle}
              aria-hidden="true"
            >
              {points.map((point, index) => (
                <span key={point.period}>
                  {labelEach ? eachLabel(point.period, index, interval) : labelIndexes.has(index) ? formatPeriod(point.period) : ''}
                </span>
              ))}
            </div>
          </div>
          <figcaption className="admin-visually-hidden">{label}の推移グラフ。数値は「表」で確認できます。</figcaption>
        </figure>
      )}

      {state.kind === 'ready' && view === 'table' && (
        <div className="admin-sales-table-scroll admin-sales-table-scroll--tall">
          <table className="admin-table admin-table--data">
            <caption className="admin-visually-hidden">売上と販売枚数の推移</caption>
            <thead>
              <tr>
                <th scope="col">{interval === 'day' ? '日付' : '月'}</th>
                <th scope="col" className="admin-table__num">売上</th>
                <th scope="col" className="admin-table__num">売上増減（{comparison}比）</th>
                <th scope="col" className="admin-table__num">販売枚数</th>
                <th scope="col" className="admin-table__num">販売枚数増減（{comparison}比）</th>
                <th scope="col" className="admin-table__num">予約件数</th>
              </tr>
            </thead>
            <tbody>
              {points.map((point) => (
                <tr key={point.period}>
                  <th scope="row" className="admin-table__mono">{formatPeriod(point.period)}</th>
                  <td className="admin-table__num">{formatYen(point.sales)}</td>
                  {change(point, 'sales')}
                  <td className="admin-table__num">{formatCount(point.tickets)}</td>
                  {change(point, 'tickets')}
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
