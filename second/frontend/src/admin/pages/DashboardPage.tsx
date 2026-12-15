import { useCallback, useMemo } from 'react'
import { getSalesSummary } from '../api/sales'
import { AdminLayout } from '../components/AdminLayout'
import type { SalesFilterQuery } from '../salesTypes'
import { DashboardKpis } from './dashboard/DashboardKpis'
import { DashboardSalesWeek } from './dashboard/DashboardSalesWeek'
import { useTodayShowings } from './dashboard/useTodayShowings'
import { useSalesResource } from './sales/useSalesQuery'
import './DashboardPage.css'
import { TodayOperations } from './TodayOperations'

const loadSummary = (filter: SalesFilterQuery, signal: AbortSignal) => getSalesSummary(filter, signal)

// ダッシュボード（/admin）。毎日の営業で「今日どうなっているか」を1画面で把握できるようにする。
// 上段：今日の集計 / 中段左：今日の上映 / 中段右：直近7日間の売上
export function DashboardPage() {
  const today = useTodayShowings()
  const { date } = today
  // 今日の売上（購入日基準）
  const salesFilter = useMemo<SalesFilterQuery>(() => ({ from: date, to: date, basis: 'purchase', movieId: '', scheduleId: '' }), [date])
  const sales = useSalesResource(loadSummary, salesFilter)
  const { retry: retrySales } = sales
  // 「更新」では上映と売上をまとめて読み直す（1分ごとの自動更新は上映だけ）
  const { refresh: refreshShowings } = today
  const refresh = useCallback(() => {
    refreshShowings()
    retrySales()
  }, [refreshShowings, retrySales])
  const showings = { ...today, refresh }

  return (
    <AdminLayout
      active="dashboard"
      eyebrow="ADMIN / DASHBOARD"
      title="ダッシュボード"
      actions={
        <>
          <a className="admin-btn admin-btn--secondary" href="/admin/reservations">
            予約を確認
          </a>
          <a className="admin-btn admin-btn--primary" href={`/admin/schedules/new?date=${date}`}>
            上映回を登録
          </a>
        </>
      }
    >
      <DashboardKpis showings={showings} sales={sales.state} />
      <div className="dashboard-main">
        <TodayOperations data={showings} />
        <DashboardSalesWeek date={date} />
      </div>
    </AdminLayout>
  )
}
