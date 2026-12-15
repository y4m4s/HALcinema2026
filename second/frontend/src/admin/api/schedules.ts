import type { Schedule, ScheduleFilters, ScheduleInput, ScheduleOptions } from '../schedules'
import { idPath, json, request, type ApiId } from './client'

const BASE = '/api/admin/schedules'

// GET /api/admin/schedules
export function listSchedules(filters: ScheduleFilters = {}) {
  const params = new URLSearchParams(Object.entries(filters).filter(([, value]) => Boolean(value)) as [string, string][])
  return request<Schedule[]>(`${BASE}?${params}`)
}

// GET /api/admin/schedules/{id}
export function getSchedule(id: ApiId) {
  return request<Schedule>(idPath(BASE, id))
}

// GET /api/admin/schedules/options
export function getScheduleOptions() {
  return request<ScheduleOptions>(`${BASE}/options`)
}

// POST /api/admin/schedules
export function createSchedule(input: ScheduleInput) {
  return request<Schedule>(BASE, json('POST', input))
}

// PUT /api/admin/schedules/{id}
export function updateSchedule(id: ApiId, input: ScheduleInput) {
  return request<Schedule>(idPath(BASE, id), json('PUT', input))
}

// DELETE /api/admin/schedules/{id}
export function deleteSchedule(id: ApiId) {
  return request<void>(idPath(BASE, id), { method: 'DELETE' })
}
