import { daysBetween, formatCount, formatDotDate, formatYen } from '../../format'
import type { SalesSummary, SalesTotals } from '../../salesTypes'
import type { SalesResource } from './useSalesQuery'

type SalesSummaryCardsProps = {
  state: SalesResource<SalesSummary>
  onRetry: () => void
  onSelectPeriod: (range: { from: string; to: string }) => void
}

const CARDS: { key: keyof SalesTotals; label: string; en: string; money: boolean; unit?: string }[] = [
  { key: 'sales', label: '売上（支払い済み）', en: 'SALES', money: true },
  { key: 'tickets', label: '販売枚数', en: 'TICKETS', money: false, unit: '枚' },
  { key: 'reservations', label: '予約件数', en: 'ORDERS', money: false, unit: '件' },
]

// 前の期間との比較。色だけに頼らず、記号と文字でも増減を示す。
function Delta({ current, previous, days }: { current: number; previous: number; days: number }) {
  const label = `直前の${days}日間比`
  if (previous === 0) {
    return <p className="admin-stat__delta" title="比較期間の実績なし">{label} ―</p>
  }
  const rate = ((current - previous) / previous) * 100
  if (Math.abs(rate) < 0.05) return <p className="admin-stat__delta">{label} ±0.0%</p>
  const up = rate > 0
  return (
    <p className={`admin-stat__delta ${up ? 'admin-stat__delta--up' : 'admin-stat__delta--down'}`}>
      <span aria-hidden="true">{up ? '▲' : '▼'}</span> {label} {up ? '+' : '−'}
      {Math.abs(rate).toFixed(1)}%
    </p>
  )
}

export function SalesSummaryCards({ state, onRetry, onSelectPeriod }: SalesSummaryCardsProps) {
  if (state.kind === 'error') {
    return (
      <div className="admin-card admin-state" role="alert">
        <p>{state.message}</p>
        <button type="button" className="admin-btn admin-btn--secondary" onClick={onRetry}>
          再読み込み
        </button>
      </div>
    )
  }

  const summary = state.kind === 'ready' ? state.data : null
  const availablePeriod = summary?.availablePeriod
  return (
    <section className="admin-sales-summary" aria-label="売上の集計" aria-busy={state.kind === 'loading'}>
      <div className="admin-stats">
        {CARDS.map((card) => (
          <div key={card.key} className="admin-card admin-stat">
            <p className="admin-stat__label">
              <span className="admin-stat__ja">{card.label}</span>
              <span className="admin-stat__en">{card.en}</span>
            </p>
            <div>
              <p className="admin-stat__value">
                {summary ? (
                  <>
                    <span className="admin-stat__num admin-stat__num--compact">
                      {card.money ? formatYen(summary.current[card.key]) : formatCount(summary.current[card.key])}
                    </span>
                    {card.unit && <span className="admin-stat__unit">{card.unit}</span>}
                  </>
                ) : (
                  <span className="admin-skeleton admin-skeleton--wide" aria-label="読み込み中" />
                )}
              </p>
              {summary && <Delta current={summary.current[card.key]} previous={summary.previous[card.key]} days={daysBetween(summary.from, summary.to)} />}
            </div>
          </div>
        ))}
      </div>
      {summary && summary.current.reservations === 0 && (
        <div className="admin-card admin-state" role="status">
          <p>{availablePeriod ? 'この期間の売上はありません。' : '集計対象の売上はありません。'}</p>
          {availablePeriod ? (
            <>
              <p>
                売上がある期間：{formatDotDate(availablePeriod.from)}〜{formatDotDate(availablePeriod.to)}
              </p>
              <button
                type="button"
                className="admin-btn admin-btn--secondary"
                onClick={() => {
                  const to = availablePeriod.to
                  onSelectPeriod({ from: `${to.slice(0, 7)}-01`, to })
                }}
              >
                最新の売上月を表示
              </button>
            </>
          ) : null}
        </div>
      )}
    </section>
  )
}
