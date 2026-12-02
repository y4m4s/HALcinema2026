import type { AdminSeat } from '../reservationTypes'
import { idPath, json, request, type ApiId } from './client'

const BASE = '/api/admin/seats'

export type SeatInput = { screenId: string; code: string; active: boolean }

// GET /api/admin/seats
export function listSeats(screenId: string) {
  return request<AdminSeat[]>(`${BASE}?${new URLSearchParams({ screenId })}`)
}

// POST /api/admin/seats
export function createSeat(input: SeatInput) {
  return request<AdminSeat>(BASE, json('POST', input))
}

// PUT /api/admin/seats/{id}
export function updateSeat(id: ApiId, input: SeatInput) {
  return request<AdminSeat>(idPath(BASE, id), json('PUT', input))
}

// DELETE /api/admin/seats/{id}
export function deleteSeat(id: ApiId) {
  return request<void>(idPath(BASE, id), { method: 'DELETE' })
}
