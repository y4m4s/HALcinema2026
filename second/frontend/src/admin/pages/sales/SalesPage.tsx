import { AdminLayout } from '../../components/AdminLayout'

// 売上管理（/admin/sales）。
// 今はページの枠だけ用意している。中身はこのファイルから作っていく。
export function SalesPage() {
  return (
    <AdminLayout active="sales" eyebrow="ADMIN / SALES" title="売上管理">
      <div className="admin-card admin-state">
        <p>この画面は準備中です。</p>
      </div>
    </AdminLayout>
  )
}
