import type { ReactNode } from 'react'
import { formatCount, formatYen } from '../../format'
import type { SalesSummary } from '../../salesTypes'
import type { SalesResource } from '../sales/useSalesQuery'
import { seatLevel, type TodayShowings } from './useTodayShowings'

type KpiProps = { label: string; en: string; value: ReactNode; unit?: string; sub?: ReactNode; href?: string; loading: boolean }

// 集計カード1枚。押すと詳しい管理画面へ移動できる。
function Kpi({ label, en, value, unit, sub, href, loading }: KpiProps) {
  const body = (
    <>
      <p className="admin-stat__label">
        <span className="admin-stat__ja">{label}</span>
        <span className="admin-stat__en">{en}</span>
      </p>
      <div>
        <p className="admin-stat__value">
          {loading ? (
            <span className="admin-skeleton admin-skeleton--wide" aria-label="読み込み中" />
          ) : (
            <>
              <span className="admin-stat__num admin-stat__num--compact">{value}</span>
              {unit && <span className="admin-stat__unit">{unit}</span>}
            </>
          )}
        </p>
        {!loading && sub && <div className="dashboard-kpi__sub">{sub}</div>}
      </div>
    </>
  )
  return href ? (
    <a className="admin-card admin-stat dashboard-kpi dashboard-kpi--link" href={href}>
      {body}
    </a>
  ) : (
    <section className="admin-card admin-stat dashboard-kpi">{body}</section>
  )
}

// 前日比。色だけに頼らず、記号と文字でも増減を示す。
function DayDelta({ current, previous }: { current: number; previous: number }) {
  if (previous === 0) return <span>前日 ―</span>
  const rate = ((current - previous) / previous) * 100
  if (Math.abs(rate) < 0.05) return <span>前日比 ±0.0%</span>
  const up = rate > 0
  return (
    <span className={up ? 'dashboard-kpi__up' : 'dashboard-kpi__down'}>
      <span aria-hidden="true">{up ? '▲' : '▼'}</span> 前日比 {up ? '+' : '−'}
      {Math.abs(rate).toFixed(1)}%
    </span>
  )
}

// ダッシュボード上段の集計カード。今日の運営で最初に見る数字を4つに絞る。
export function DashboardKpis({ showings, sales }: { showings: TodayShowings; sales: SalesResource<SalesSummary> }) {
  const { date, now, items } = showings
  const published = (items ?? []).filter((item) => item.status === 'published')
  const upcoming = published.filter((item) => Date.parse(item.startAt) > now)
  const capacity = published.reduce((sum, item) => sum + item.capacity, 0)
  const occupied = published.reduce((sum, item) => sum + item.occupied, 0)
  const { rate } = seatLevel({ capacity, occupied })
  const leftBeforeStart = upcoming.reduce((sum, item) => sum + seatLevel(item).left, 0)
  const showingsLoading = items === null && !showings.error
  const summary = sales.kind === 'ready' ? sales.data : null

  return (
    <div className="dashboard-kpis" aria-label="今日の集計">
      <Kpi
        label="今日の売上"
        en="SALES"
        href={`/admin/sales?from=${date}&to=${date}`}
        loading={sales.kind === 'loading'}
        value={summary ? formatYen(summary.current.sales) : '—'}
        sub={
          summary ? (
            <>
              <DayDelta current={summary.current.sales} previous={summary.previous.sales} />
              <span>
                {formatCount(summary.current.tickets)}枚・{formatCount(summary.current.reservations)}件
              </span>
            </>
          ) : (
            <span>売上を読み込めませんでした</span>
          )
        }
      />
      <Kpi
        label="本日の上映"
        en="SHOWINGS"
        href={`/admin/schedules?date=${date}`}
        loading={showingsLoading}
        value={items ? formatCount(published.length) : '—'}
        unit="回"
        sub={<span>これから {formatCount(upcoming.length)}回</span>}
      />
      <Kpi
        label="本日分の予約"
        en="BOOKINGS"
        href="/admin/reservations"
        loading={showingsLoading}
        value={items ? formatCount(published.reduce((sum, item) => sum + item.orders, 0)) : '—'}
        unit="件"
        sub={<span>販売済み {formatCount(occupied)}席</span>}
      />
      <Kpi
        label="本日の販売率"
        en="OCCUPANCY"
        loading={showingsLoading}
        value={items && rate !== null ? rate : '—'}
        unit={items && rate !== null ? '%' : undefined}
        sub={
          <>
            <span>開始前の残席 {formatCount(leftBeforeStart)}席</span>
            <span className="dashboard-kpi__bar" aria-hidden="true">
              <span style={{ width: `${rate ?? 0}%` }} />
            </span>
          </>
        }
      />
    </div>
  )
}
