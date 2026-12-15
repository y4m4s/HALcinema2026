import type { AdminExpiry } from '../adminActivity'
import { adminFetch, type AdminSession } from '../auth'

// 認証API。401（未認証・期限切れ）は例外にせず null を返し、呼び出し側でログイン画面へ移動させる。

const BASE = '/api/admin/auth'

// GET /api/admin/auth/me
export async function getAuthMe(): Promise<AdminSession | null> {
  const response = await fetch(`${BASE}/me`, { credentials: 'same-origin', cache: 'no-store' })
  if (response.status === 401) return null
  if (!response.ok) throw new Error('認証状態を確認できませんでした。')
  return response.json() as Promise<AdminSession>
}

// GET /api/admin/auth/me（ログイン中の期限確認。延長はしない）
export async function getAuthExpiry(): Promise<AdminExpiry | null> {
  const response = await adminFetch(`${BASE}/me`, { method: 'GET' })
  if (response.status === 401) return null
  if (!response.ok) throw new Error('認証状態を確認できませんでした。')
  return response.json() as Promise<AdminExpiry>
}

// POST /api/admin/auth/login
export async function login(id: string, password: string): Promise<AdminSession> {
  const response = await fetch(`${BASE}/login`, {
    method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id, password }),
  })
  const data = await response.json() as AdminSession & { error?: string }
  if (!response.ok) throw new Error(data.error || 'ログインに失敗しました。')
  return data
}

// POST /api/admin/auth/logout
export async function logout(): Promise<void> {
  const response = await adminFetch(`${BASE}/logout`, { method: 'POST' })
  if (!response.ok && response.status !== 401) throw new Error('ログアウトに失敗しました。再度お試しください。')
}

// POST /api/admin/auth/activity（実操作の通知。無操作期限を延長する）
export async function postActivity(): Promise<AdminExpiry | null> {
  const response = await adminFetch(`${BASE}/activity`, { method: 'POST' })
  if (response.status === 401) return null
  if (!response.ok) throw new Error('認証状態を確認できませんでした。')
  return response.json() as Promise<AdminExpiry>
}
