import { lazy, Suspense } from 'react'
import App from './App.tsx'
import { isAdminPath } from './admin/routes'

// 管理画面は一般ページと別のバンドルに分けて読み込む。
const AdminApp = lazy(() => import('./admin/AdminApp'))

export function Root() {
  if (!isAdminPath(window.location.pathname)) return <App />
  return (
    <Suspense fallback={null}>
      <AdminApp />
    </Suspense>
  )
}
