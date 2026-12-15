import { metricValue, growth, difference, type Metric } from './comparison'
import { useState } from 'react'
import { formatCount, formatDotDate, formatPeriod, formatYen, weekdayOf } from '../../format'
import type { SalesInterval, SalesTrends, SalesTrendPoint } from '../../salesTypes'
import type { SalesResource } from './useSalesQuery'

type SalesTrendChartProps = {
  allPurchases: boolean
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
export function SalesTrendChart({ allPurchases, from, to, state, interval, exportUrl, onIntervalChange, onRetry }: SalesTrendChartProps) {
  const [view, setView] = useState<'chart' | 'table'>('chart')
  const points = state.kind === 'ready' ? state.data.points : []
  const [metric, setMetric] = useState<Metric>('sales')
  const [year, setYear] = useState(false)
  const [showTargets, setShowTargets] = useState(true)
  const eligible = interval === 'month' && allPurchases
  const hasTargets = points.some(p => p.target)
  const showLine = eligible && metric === 'sales' && showTargets && hasTargets
  const [tip, setTip] = useState<{ period: string; left: number } | null>(null)
  const active = points.find(p => p.period === tip?.period)
  function inspect(button: HTMLButtonElement, period: string) {
    const rect = button.getBoundingClientRect()
    const figure = button.closest('figure')!.getBoundingClientRect()
    const center = rect.left + rect.width / 2 - figure.left
    // 横スクロール中もツールチップは表示領域内の反対側に置く。
    const left = center < figure.width / 2 ? center + 12 : center - 244
    setTip({ period, left: Math.max(4, Math.min(left, figure.width - 236)) })
  }
  const monthly = interval === 'month'
  const comparison = monthly ? (view === 'table' && year ? '前年同月' : '前月') : '先週同曜日'
  const label = metric === 'sales' ? '売上' : '販売枚数'
  const format = (value: number) => metricValue(value, metric)
  const base = (point: SalesTrendPoint) => monthly && view === 'table' && year && point.lastYear ? point.lastYear : point.previous
  const total = points.reduce((sum, point) => sum + point[metric], 0)
  const largest = Math.max(0, ...points.flatMap(p => [p[metric], showLine ? p.target ?? 0 : 0]))
  const max = largest + largest % 2
  const ranked = points.filter(p => state.kind === 'ready' && p.period <= state.data.generatedAt.slice(0, p.period.length))
    .sort((a, b) => a[metric] - b[metric])
  const low = ranked[0]
  const peak = ranked.at(-1)
  function tooltip(p: SalesTrendPoint) {
    const current = p[metric]
    const previous = base(p)[metric]
    const goal = eligible && metric === 'sales' && p.target
      ? ` 目標${formatYen(p.target)} 達成率${(current / p.target * 100).toFixed(1)}% 目標差額${difference(current,p.target,metric)}` : ''
    return `${formatPeriod(p.period)}  ${format(current)}${goal}${p.lastYear ? ' 前年同月比' + growth(current,p.lastYear[metric]) : ''}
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
        {monthly && view === 'table' && <div className="admin-filter" role="group" aria-label="比較対象">
          <button className="admin-filter__item" aria-pressed={!year} onClick={() => setYear(false)}>前月比</button>
          <button className="admin-filter__item" aria-pressed={year} onClick={() => setYear(true)}>前年同月比</button>
        </div>}
        {eligible && metric === 'sales' && view === 'chart' && state.kind === 'ready' && (
          hasTargets ? <label className="sales-comparison__toggle">
            <input type="checkbox" checked={showTargets} onChange={e => setShowTargets(e.target.checked)} />
            <span className="sales-comparison__sample" aria-hidden="true" />
            売上目標を表示
          </label> : <a className="admin-link" href="/admin">売上目標は未設定です。ダッシュボードで設定</a>
        )}
        {state.kind === 'ready' && state.data.basis === 'purchase' && from <= state.data.generatedAt.slice(0, 10) && to >= state.data.generatedAt.slice(0, 10) &&
          <span>{monthly ? '当月' : '本日'}の増減率は同時刻までの実績で比較</span>}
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
      {state.kind === 'ready' && max === 0 && <p className="admin-state admin-state--inline">対象期間に{label}はありません。</p>}

      {state.kind === 'ready' && max > 0 && view === 'chart' && (
        <figure className="admin-sales-chart" onPointerLeave={e => { if (e.pointerType !== 'touch') setTip(null) }}
          onKeyDown={e => { if (e.key === 'Escape') setTip(null) }}>
          {active && tip && (
            <div className="sales-trend-tip" style={{ left: tip.left }} aria-hidden="true">
              <strong>{formatPeriod(active.period)}</strong>
              <div>{label}<b>{format(active[metric])}</b></div>
              {eligible && metric === 'sales' && (active.target ? <>
                <div>売上目標<b>{formatYen(active.target)}</b></div>
                <div>達成率<b>{(active.sales / active.target * 100).toFixed(1)}%</b></div>
                <div>目標差額<b>{difference(active.sales, active.target, 'sales')}</b></div>
              </> : <div>売上目標<b>未設定</b></div>)}
              <div>{comparison}<b>{format(base(active)[metric])}</b></div>
              {!monthly && <div>増減<b>{difference(active[metric], base(active)[metric], metric)}</b></div>}
              {active.lastYear && <div>前年同月比<b>{growth(active[metric], active.lastYear[metric])}</b></div>}
              <div>{comparison}比<b>{growth(active[metric], base(active)[metric])}</b></div>
            </div>
          )}
          <div className="admin-sales-chart__scale" aria-hidden="true">
            <span>{format(max)}</span>
            <span>{format(Math.round(max / 2))}</span>
            <span>{format(0)}</span>
          </div>
          <div className="admin-sales-chart__plot" onScroll={() => setTip(null)}>
            <div
              className="admin-sales-chart__bars"
              style={plotStyle}
              role="group"
              aria-label={`${points.length}${interval === 'day' ? '日' : 'か月'}分の${label}推移。合計${format(total)}、${comparison}と比較。`}
            >
              {/* 1本ずつ等幅の列を割り当て、棒は列の中央に上限幅で置く。本数が少なくても棒どうしの間隔が空く */}
              {points.map((point) => (
                <button key={point.period} type="button" className="admin-sales-chart__col"
                  aria-label={tooltip(point)}
                  onPointerEnter={e => inspect(e.currentTarget, point.period)}
                  onFocus={e => inspect(e.currentTarget, point.period)}
                  onClick={e => inspect(e.currentTarget, point.period)}
                  onBlur={() => setTip(null)}>
                  <span className="admin-sales-chart__bar" style={{ height: `${point[metric] / max * 100}%` }} />
                </button>
              ))}
              {showLine && (
                <svg className="sales-trend-line" viewBox={`0 0 ${points.length * 2} 100`} preserveAspectRatio="none" aria-hidden="true">
                  {points.map((p, i) => {
                    if (!p.target) return null
                    const next = points[i + 1]?.target
                    const y = 100 - p.target / max * 100
                    return <g key={p.period}>
                      {next && <line x1={2 * i + 1} x2={2 * i + 3} y1={y} y2={100 - next / max * 100}
                        vectorEffect="non-scaling-stroke" stroke="currentColor" strokeWidth="2" strokeDasharray="6 5" />}
                      <line x1={2 * i + 1} x2={2 * i + 1} y1={y} y2={y + 0.01}
                        stroke="currentColor" strokeLinecap="round" strokeWidth="6" vectorEffect="non-scaling-stroke" />
                    </g>
                  })}
                </svg>
              )}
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
                {eligible && ['売上目標', '達成率', '目標差額'].map(title =>
                  <th key={title} scope="col" className="admin-table__num">{title}</th>)}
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
                  {eligible && <>
                    <td className="admin-table__num">{point.target ? formatYen(point.target) : '未設定'}</td>
                    <td className="admin-table__num">{point.target ? (point.sales / point.target * 100).toFixed(1) + '%' : '—'}</td>
                    <td className="admin-table__num" data-change={point.target && Math.sign(point.sales - point.target)}>
                      {point.target ? difference(point.sales, point.target, 'sales') : '—'}
                    </td>
                  </>}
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
