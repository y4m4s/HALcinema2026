import { request } from './api'

export type ScheduleStatus = 'draft' | 'published' | 'cancelled'
export type DisplayStatus = ScheduleStatus | 'ended'
export type ScheduleInput = {
  movieId: string
  screenId: string
  date: string
  startTime: string
  status: ScheduleStatus
  notes: string
}
export type Schedule = {
  id: number
  movieId: string
  movieTitle: string
  moviePosterUrl: string
  screenId: string
  screenName: string
  startAt: string
  endAt: string
  status: ScheduleStatus
  displayStatus: DisplayStatus
  notes: string
  reservationCount: number
  createdAt: string
  updatedAt: string
}
export type Screen = { id: string; name: string; type: string; capacity: number }
export type ScheduleOptions = { screens: Screen[]; preparationMinutes: number }
export type ScheduleFilters = { date?: string; screenId?: string; q?: string; status?: string; order?: string }
export type ScheduleErrors = Partial<Record<keyof ScheduleInput, string>>

export const SCHEDULE_STATUSES: { value: DisplayStatus; label: string }[] = [
  { value: 'draft', label: '下書き' }, { value: 'published', label: '公開' },
  { value: 'cancelled', label: '中止' }, { value: 'ended', label: '終了' },
]
const BASE = '/api/admin/schedules'
export const listSchedules = (filters: ScheduleFilters = {}) =>
  request<Schedule[]>(`${BASE}?${new URLSearchParams(Object.entries(filters).filter(([, value]) => Boolean(value)) as [string, string][])}`)
export const getSchedule = (id: string) => request<Schedule>(`${BASE}/${encodeURIComponent(id)}`)
export const getScheduleOptions = () => request<ScheduleOptions>(`${BASE}/options`)
export const saveSchedule = (input: ScheduleInput, id?: string) => request<Schedule>(id ? `${BASE}/${encodeURIComponent(id)}` : BASE, {
  method: id ? 'PUT' : 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input),
})
export const deleteSchedule = (id: number) => request<void>(`${BASE}/${id}`, { method: 'DELETE' })

export { jstParts, todayJST, scheduleWeek, weekFromDate, rangeLabel, scheduleEnd, hasOverlap, validateScheduleInput } from './schedule-rules'
