import { AdminLayout } from '../../components/AdminLayout'

// スケジュール管理（/admin/schedules）。
// 今はページの枠だけ用意している。中身はこのファイルから作っていく。
export function SchedulesPage() {
  return (
    <AdminLayout active="schedules" eyebrow="ADMIN / SCHEDULES" title="スケジュール管理">
      <div className="admin-card admin-state">
        <p>この画面は準備中です。</p>
      </div>
    </AdminLayout>
  )
}
