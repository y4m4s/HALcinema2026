import type { Schedule, ScheduleInput, ScheduleErrors } from './schedules'

// Explicit JST conversion works on computers configured to another timezone.
export function jstParts(value: string | Date) {
  const date = new Date(new Date(value).getTime() + 9 * 60 * 60 * 1000)
  if (!Number.isFinite(date.getTime())) return { date: '', time: '' }
  const iso = date.toISOString()
  return { date: iso.slice(0, 10), time: iso.slice(11, 16) }
}
export const todayJST = () => jstParts(new Date()).date
export function scheduleWeek(now: Date) {
  const first = Date.parse(`${jstParts(now).date}T00:00:00Z`)
  return Array.from({ length: 7 }, (_, index) => {
    const day = new Date(first + index * 86_400_000)
    return {
      date: day.toISOString().slice(0, 10),
      label: `${day.getUTCMonth() + 1}/${day.getUTCDate()}（${'日月火水木金土'[day.getUTCDay()]}）`,
    }
  })
}
export function scheduleEnd(date: string, clock: string, duration: number) {
  if (!date || !clock || !duration) return ''
  const start = new Date(`${date}T${clock}:00+09:00`)
  return Number.isFinite(start.getTime()) ? new Date(start.getTime() + duration * 60_000).toISOString() : ''
}
export function hasOverlap(start: string, end: string, screenId: string, schedules: Schedule[], preparationMinutes: number, excludeId?: number) {
  const a = new Date(start).getTime(), b = new Date(end).getTime(), gap = preparationMinutes * 60_000
  return schedules.some((item) => item.id !== excludeId && item.screenId === screenId && item.status !== 'cancelled'
    && new Date(item.startAt).getTime() < b + gap && new Date(item.endAt).getTime() + gap > a)
}
export function validateScheduleInput(input: ScheduleInput): ScheduleErrors {
  const errors: ScheduleErrors = {}
  if (!input.movieId) errors.movieId = '作品を選択してください'
  if (!input.screenId) errors.screenId = 'スクリーンを選択してください'
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.date) || jstParts(`${input.date}T00:00:00+09:00`).date !== input.date) errors.date = '正しい上映日を入力してください'
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(input.startTime)) errors.startTime = '開始時刻を入力してください'
  if (!['draft', 'published', 'cancelled'].includes(input.status)) errors.status = '公開状態を選択してください'
  if ([...input.notes.trim()].length > 1000) errors.notes = '備考は1000文字以内で入力してください'
  return errors
}

export const weekFromDate = (date: string) => scheduleWeek(new Date(`${date}T12:00:00+09:00`))
export const rangeLabel = (start: string) => {
  const end = weekFromDate(start)[6].date
  return `${start.replaceAll('-', '/')} 〜 ${end.replaceAll('-', '/')}`
}
