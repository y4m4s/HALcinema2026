import { request, json } from './client'

export type Showing = {
  id: number
  movie: string
  screen: string
  startAt: string
  reserved: number
  admitted: number
}

export type Entry = {
  id: number
  scheduleId: number
  reservationNo: string
  issueNo: string
  seat: string
  operator: string
  admittedAt: string
  correctedAt: string
  correctedBy: string
  reason: string
}

export type Report = { showings: Showing[]; history: Entry[] }

export function getAdmissions(date: string, signal: AbortSignal) {
  return request<Report>('/api/admin/admissions?' + new URLSearchParams({ date }), { signal, cache: 'no-store' })
}

export function correctEntry(id: number, reason: string) {
  return request<void>(`/api/admin/admissions/${id}/correct`, json('POST', { reason }))
}
