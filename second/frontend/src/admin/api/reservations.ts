import type {
  AdminReservation, AdminSeat, ReservationCreate, ReservationMeta, ReservationStatus, ReservationUpdate,
} from '../reservationTypes'
import { idPath, json, request, type ApiId } from './client'

const BASE = '/api/admin/reservations'

// GET /api/admin/reservations/meta
export function getReservationMeta() {
  return request<ReservationMeta>(`${BASE}/meta`)
}

// GET /api/admin/reservations
export function listReservations(filters: { scheduleId?: number; status?: string; q?: string }) {
  const params = new URLSearchParams()
  if (filters.scheduleId) params.set('scheduleId', String(filters.scheduleId))
  if (filters.status) params.set('status', filters.status)
  if (filters.q) params.set('q', filters.q)
  return request<AdminReservation[]>(`${BASE}?${params}`)
}

// GET /api/admin/reservations/{reservationNo}
export function getReservation(reservationNo: string) {
  return request<AdminReservation>(idPath(BASE, reservationNo))
}

// GET /api/admin/reservations/schedules/{id}/seats
export function getScheduleSeats(scheduleId: ApiId) {
  return request<AdminSeat[]>(`${idPath(`${BASE}/schedules`, scheduleId)}/seats`)
}

// POST /api/admin/reservations（二重送信防止のため Idempotency-Key を付ける）
export function createReservation(input: ReservationCreate, idempotencyKey: string) {
  return request<{ reservationId: string; amount: number; status: ReservationStatus }>(
    BASE, json('POST', input, { 'Idempotency-Key': idempotencyKey }),
  )
}

// PUT /api/admin/reservations/{reservationNo}
export function updateReservation(reservationNo: string, input: ReservationUpdate) {
  return request<AdminReservation>(idPath(BASE, reservationNo), json('PUT', input))
}

// DELETE /api/admin/reservations/{reservationNo}
// 予約の取消。履歴を残して座席を解放する業務操作なので、削除ではなく cancel と呼ぶ。
export function cancelReservation(reservationNo: string) {
  return request<void>(idPath(BASE, reservationNo), { method: 'DELETE' })
}
