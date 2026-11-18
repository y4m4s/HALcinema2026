import type { AdminMovie, MovieFieldErrors, MovieInput } from './types'
import { adminFetch } from './auth'

export class AdminApiError extends Error {
  readonly fieldErrors: MovieFieldErrors
  readonly status: number

  constructor(message: string, status = 0, fieldErrors: MovieFieldErrors = {}) {
    super(message)
    this.status = status
    this.fieldErrors = fieldErrors
  }
}

const BASE = '/api/admin/movies'

export async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response
  try {
    response = await adminFetch(path, init)
  } catch {
    throw new AdminApiError('サーバーに接続できませんでした。通信環境を確認してください。')
  }

  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as { error?: string; fields?: MovieFieldErrors } | null
    throw new AdminApiError(body?.error || '処理に失敗しました。時間をおいて再度お試しください。', response.status, body?.fields ?? {})
  }
  if (response.status === 204) return undefined as T
  return (await response.json()) as T
}

// 入力値は JSON の "data"、ポスター画像は "poster" として multipart で送る。
function toFormData(input: MovieInput) {
  const { poster, ...data } = input
  const form = new FormData()
  form.append('data', JSON.stringify(data))
  if (poster) form.append('poster', poster)
  return form
}

export function listMovies() {
  return request<AdminMovie[]>(BASE)
}

export function getMovie(id: string) {
  return request<AdminMovie>(`${BASE}/${encodeURIComponent(id)}`)
}

export function createMovie(input: MovieInput) {
  return request<AdminMovie>(BASE, { method: 'POST', body: toFormData(input) })
}

export function updateMovie(id: string, input: MovieInput) {
  return request<AdminMovie>(`${BASE}/${encodeURIComponent(id)}`, { method: 'PUT', body: toFormData(input) })
}

export function deleteMovie(id: string) {
  return request<void>(`${BASE}/${encodeURIComponent(id)}`, { method: 'DELETE' })
}
