import type { MovieFieldErrors } from '../types'
import { adminFetch } from '../auth'

// 管理画面APIの共通クライアント。各APIファイルはここの request() を通して呼び出す。

export class AdminApiError extends Error {
  readonly fieldErrors: MovieFieldErrors
  readonly status: number

  constructor(message: string, status = 0, fieldErrors: MovieFieldErrors = {}) {
    super(message)
    this.status = status
    this.fieldErrors = fieldErrors
  }
}

// パスに埋め込むID。数値・文字列のどちらでも受け取り、必ずエンコードする。
export type ApiId = string | number

export function idPath(base: string, id: ApiId) {
  return `${base}/${encodeURIComponent(String(id))}`
}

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

// JSONボディを送るリクエストの設定を作る。
export function json(method: string, body: unknown, headers?: HeadersInit): RequestInit {
  return { method, headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) }
}
