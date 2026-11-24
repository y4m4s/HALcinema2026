import { createContext, useContext } from 'react'
import type { AdminExpiry } from './adminActivity'

export type AdminSession = AdminExpiry & { admin: { id: number; loginId: string }; csrfToken: string }
export const AdminSessionContext = createContext<AdminSession | null>(null)
export const useAdminSession = () => useContext(AdminSessionContext)
let csrfToken = ''
export function setAdminSession(session: AdminSession | null) { csrfToken = session?.csrfToken ?? '' }

export async function adminFetch(path: string, init?: RequestInit) {
  const headers = new Headers(init?.headers)
  if (!['GET', 'HEAD', 'OPTIONS'].includes((init?.method ?? 'GET').toUpperCase())) headers.set('X-CSRF-Token', csrfToken)
  const response = await fetch(path, { ...init, headers, credentials: 'same-origin', cache: 'no-store' })
  if (response.status === 401 && path !== '/api/admin/auth/login' && path !== '/api/admin/auth/logout') {
    setAdminSession(null)
    window.dispatchEvent(new Event('admin-session-expired'))
  }
  return response
}

export function showAdminLogin() {
  if (window.location.pathname.replace(/\/+$/, '') !== '/admin/login') {
    window.location.replace(`/admin/login?next=${encodeURIComponent(window.location.pathname + window.location.search)}`)
  }
}

export async function logoutAdmin() {
  const response = await adminFetch('/api/admin/auth/logout', { method: 'POST' })
  if (!response.ok && response.status !== 401) throw new Error('ログアウトに失敗しました。再度お試しください。')
  setAdminSession(null)
  window.location.replace('/admin/login')
}
