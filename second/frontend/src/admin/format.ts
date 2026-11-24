// "2026-09-05" -> "2026.09.05"
export function formatDotDate(value: string) {
  return value ? value.replaceAll('-', '.') : '―'
}

// ISO日時 -> "2026/09/27 14:32"
export function formatDateTime(value: string) {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '―'
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}/${pad(date.getMonth() + 1)}/${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

// ISO日時 -> "2時間前" / "昨日" / "3日前"
export function formatRelativeTime(value: string, now = new Date()) {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '―'
  const minutes = Math.floor((now.getTime() - date.getTime()) / 60000)
  if (minutes < 1) return 'たった今'
  if (minutes < 60) return `${minutes}分前`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}時間前`
  const days = Math.floor(hours / 24)
  if (days === 1) return '昨日'
  if (days < 30) return `${days}日前`
  return formatDateTime(value).slice(0, 10)
}

// ---------- 売上管理用（端末の時刻設定に関係なく日本時間で表示する） ----------

const JST = 'Asia/Tokyo'

const jstDateFormatter = new Intl.DateTimeFormat('en-CA', { timeZone: JST, year: 'numeric', month: '2-digit', day: '2-digit' })
const jstDateTimeFormatter = new Intl.DateTimeFormat('ja-JP', {
  timeZone: JST,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
})
const jstShowtimeFormatter = new Intl.DateTimeFormat('ja-JP', {
  timeZone: JST,
  month: '2-digit',
  day: '2-digit',
  weekday: 'short',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
})

// 1234567 -> "¥1,234,567"
export function formatYen(value: number) {
  return `¥${value.toLocaleString('ja-JP')}`
}

export function formatCount(value: number) {
  return value.toLocaleString('ja-JP')
}

// ISO日時 -> 日本時間の "2026/12/01 12:00"
export function formatJstDateTime(value: string) {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '―' : jstDateTimeFormatter.format(date)
}

// ISO日時 -> 日本時間の "12/01(火) 10:00"
export function formatJstShowtime(value: string) {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '―' : jstShowtimeFormatter.format(date)
}

// 日本時間の今日 "2026-11-10"
export function todayJst(now = new Date()) {
  return jstDateFormatter.format(now)
}

// "2026-11-10" に日数を足した日付（タイムゾーンの影響を受けないよう UTC で計算する）
export function addDays(date: string, days: number) {
  const [y, m, d] = date.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10)
}

// "2026-11-10" が実在する日付か
export function isValidDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  return addDays(value, 0) === value
}

// "2026-11-10" の曜日（0=日曜）
export function weekdayOf(date: string) {
  const [y, m, d] = date.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay()
}

// 両端を含む日数
export function daysBetween(from: string, to: string) {
  const toTime = (value: string) => {
    const [y, m, d] = value.split('-').map(Number)
    return Date.UTC(y, m - 1, d)
  }
  return Math.round((toTime(to) - toTime(from)) / 86400000) + 1
}

// "2026-11-10" -> "2026.11.10"、"2026-11" -> "2026年11月"
export function formatPeriod(value: string) {
  if (/^\d{4}-\d{2}$/.test(value)) return `${value.slice(0, 4)}年${Number(value.slice(5))}月`
  return formatDotDate(value)
}

export function formatFileSize(bytes: number) {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))}KB`
  return `${(bytes / 1024 / 1024).toFixed(1)}MB`
}

export function fileNameFromUrl(url: string) {
  try {
    const path = new URL(url, window.location.origin).pathname
    return decodeURIComponent(path.split('/').pop() || '')
  } catch {
    return ''
  }
}
