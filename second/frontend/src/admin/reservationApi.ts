import { adminFetch } from './auth'

export type ReservationStatus = 'pending' | 'confirmed' | 'cancelled' | 'used' | 'expired'

export type AdminSchedule = {
  id: number
  movieId: string
  movieTitle: string
  screenId: string
  screenName: string
  startAt: string
  endAt: string
}

export type AdminSeat = {
  id: number
  code: string
  active: boolean
  reservationNo: string
  reservationStatus: string
}

export type AdminReservation = {
  reservationNo: string
  scheduleId: number
  status: ReservationStatus
  customer: { name: string; nameKana: string; email: string; tel: string }
  movieTitle: string
  screenName: string
  startAt: string
  createdAt: string
  paymentMethod: string
  paymentStatus: string
  amount: number
  seats: string[]
  tickets?: { code: string; name: string; count: number; price: number }[]
}

export type ReservationMeta = {
  schedules: AdminSchedule[]
  screens: { id: string; name: string }[]
  ticketTypes: { code: string; name: string; price: number; requiredSeats: number }[]
  paymentMethods: { code: string; name: string }[]
}

export type ReservationCreate = {
  movieId: string
  screen: string
  start: string
  end: string
  date: string
  seats: string[]
  tickets: Record<string, number>
  couponCode: string
  paymentMethod: string
  customer: AdminReservation['customer']
}

export type ReservationUpdate = {
  customer: AdminReservation['customer']
  seats?: string[]
  status: ReservationStatus
}

const BASE = '/api/admin/reservations'

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response
  try {
    response = await adminFetch(path, init)
  } catch {
    throw new Error('サーバーに接続できませんでした。')
  }
  if (!response.ok) {
    const body = await response.json().catch(() => null) as { error?: string } | null
    throw new Error(body?.error || `処理に失敗しました (${response.status})。`)
  }
  if (response.status === 204) return undefined as T
  return response.json() as Promise<T>
}

function json(method: string, body: unknown, headers?: HeadersInit): RequestInit {
  return { method, headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) }
}

export const getReservationMeta = () => request<ReservationMeta>(`${BASE}/meta`)

export function listAdminReservations(filters: { scheduleId?: number; status?: string; q?: string }) {
  const params = new URLSearchParams()
  if (filters.scheduleId) params.set('scheduleId', String(filters.scheduleId))
  if (filters.status) params.set('status', filters.status)
  if (filters.q) params.set('q', filters.q)
  return request<AdminReservation[]>(`${BASE}?${params}`)
}

export const getAdminReservation = (no: string) => request<AdminReservation>(`${BASE}/${encodeURIComponent(no)}`)
export const getScheduleSeats = (id: number) => request<AdminSeat[]>(`${BASE}/schedules/${id}/seats`)

export function createAdminReservation(input: ReservationCreate, key: string) {
  return request<{ reservationId: string; amount: number; status: ReservationStatus }>(BASE, json('POST', input, { 'Idempotency-Key': key }))
}

export const updateAdminReservation = (no: string, input: ReservationUpdate) =>
  request<AdminReservation>(`${BASE}/${encodeURIComponent(no)}`, json('PUT', input))

export const cancelAdminReservation = (no: string) =>
  request<void>(`${BASE}/${encodeURIComponent(no)}`, { method: 'DELETE' })

export const listAdminSeats = (screenId: string) =>
  request<AdminSeat[]>(`/api/admin/seats?screenId=${encodeURIComponent(screenId)}`)

export const createAdminSeat = (input: { screenId: string; code: string; active: boolean }) =>
  request<AdminSeat>('/api/admin/seats', json('POST', input))

export const updateAdminSeat = (id: number, input: { screenId: string; code: string; active: boolean }) =>
  request<AdminSeat>(`/api/admin/seats/${id}`, json('PUT', input))

export const deleteAdminSeat = (id: number) =>
  request<void>(`/api/admin/seats/${id}`, { method: 'DELETE' })
