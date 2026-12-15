import { SalesTargets, TargetPace } from './dashboard/SalesTargets'
import { useMemo, useState } from 'react'
import { getSalesTrends } from '../api/sales'
import { AdminLayout } from '../components/AdminLayout'
import { addDays } from '../format'
import { DashboardKpis } from './dashboard/DashboardKpis'
import { DashboardSalesWeek } from './dashboard/DashboardSalesWeek'
import { useTodayShowings } from './dashboard/useTodayShowings'
import { useSalesResource } from './sales/useSalesQuery'
import './DashboardPage.css'
import { TodayOperations } from './TodayOperations'

// ダッシュボード（/admin）。毎日の営業で「今日どうなっているか」を1画面で把握できるようにする。
// 上段：今日の集計 / 中段左：今日の上映 / 中段右：直近7日間の売上
export function DashboardPage() {
  const [editing, setEditing] = useState(false)
  const today = useTodayShowings()
  const { date } = today
  const weekArgs = useMemo(() => ({ from: addDays(date, -6), to: date, basis: 'purchase' as const, movieId: '', scheduleId: '', interval: 'day' as const }), [date])
  const monthArgs = useMemo(() => ({ ...weekArgs, from: date.slice(0, 7) + '-01', interval: 'month' as const }), [weekArgs, date])
  const week = useSalesResource(getSalesTrends, weekArgs)
  const month = useSalesResource(getSalesTrends, monthArgs)
  const refresh = () => {
    today.refresh()
    week.retry()
    month.retry()
  }
  const showings = { ...today, refresh }

  return (
    <AdminLayout
      active="dashboard"
      eyebrow="ADMIN / DASHBOARD"
      title="ダッシュボード"
      actions={
        <>
          <button className="admin-btn admin-btn--secondary" onClick={() => setEditing(true)}>売上目標設定</button>
          <a className="admin-btn admin-btn--secondary" href="/admin/reservations">
            予約を確認
          </a>
          <a className="admin-btn admin-btn--primary" href={`/admin/schedules/new?date=${date}`}>
            上映回を登録
          </a>
        </>
      }
    >
      <DashboardKpis date={date} week={week.state} month={month.state} edit={() => setEditing(true)} />
      {month.state.kind === 'ready' && month.state.data.points[0] && <TargetPace date={date} point={month.state.data.points[0]} />}
      {editing && <SalesTargets date={date} close={() => setEditing(false)} saved={() => { setEditing(false); month.retry() }} />}
      <div className="dashboard-main">
        <TodayOperations data={showings} />
        <DashboardSalesWeek date={date} state={week.state} retry={week.retry} />
      </div>
    </AdminLayout>
  )
}
