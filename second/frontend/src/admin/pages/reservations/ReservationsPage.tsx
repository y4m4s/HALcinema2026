import { AdminLayout } from '../../components/AdminLayout'

// 座席/予約管理（/admin/reservations）。
// 今はページの枠だけ用意している。中身はこのファイルから作っていく。
export function ReservationsPage() {
  return (
    <AdminLayout active="reservations" eyebrow="ADMIN / RESERVATIONS" title="座席/予約管理">
      <div className="admin-card admin-state">
        <p>この画面は準備中です。</p>
      </div>
    </AdminLayout>
  )
}
