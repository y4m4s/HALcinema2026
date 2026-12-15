import { daysBetween, isValidDate } from '../../format.ts'

// 数字8桁、ハイフン・スラッシュ区切り、全角数字を受け付ける。
export function parseDateInput(input: string): string | null {
  const text = input.normalize('NFKC').trim()
  const match = /^(\d{4})(?:[-/](\d{1,2})[-/](\d{1,2})|(\d{2})(\d{2}))$/.exec(text)
  if (!match) return null
  const date = `${match[1]}-${(match[2] ?? match[4]).padStart(2, '0')}-${(match[3] ?? match[5]).padStart(2, '0')}`
  return isValidDate(date) ? date : null
}

// ---------- 月単位の期間（月別表示で使う） ----------
// 月は "YYYY-MM"、日付は "YYYY-MM-DD" で扱う。最長12か月なら366日以内に収まり、APIの期間上限を超えない。
export const MAX_MONTHS = 12

// "2026-11" に月数を足した月
export function addMonths(month: string, months: number) {
  const [year, m] = month.split('-').map(Number)
  return new Date(Date.UTC(year, m - 1 + months, 1)).toISOString().slice(0, 7)
}

// 両端を含む月数
export function monthsBetween(from: string, to: string) {
  const [fy, fm] = from.split('-').map(Number)
  const [ty, tm] = to.split('-').map(Number)
  return (ty - fy) * 12 + (tm - fm) + 1
}

// 月の末日
export function monthEnd(month: string) {
  const [year, m] = month.split('-').map(Number)
  return new Date(Date.UTC(year, m, 0)).toISOString().slice(0, 10)
}

// 開始月の1日〜終了月の末日。終了月が今月なら、まだ来ていない日を含めないよう今日までにする。
export function monthRange(fromMonth: string, toMonth: string, today: string) {
  return { from: `${fromMonth}-01`, to: toMonth === today.slice(0, 7) ? today : monthEnd(toMonth) }
}

// 今月を含む直近nか月（今月なら n=1、1年なら n=12）
export function recentMonths(months: number, today: string) {
  const current = today.slice(0, 7)
  return monthRange(addMonths(current, -(months - 1)), current, today)
}

export function monthRangeError(fromMonth: string, toMonth: string) {
  if (fromMonth > toMonth) return '終了月は開始月以降の月にしてください'
  if (monthsBetween(fromMonth, toMonth) > MAX_MONTHS) return `期間は${MAX_MONTHS}か月以内で指定してください`
  return ''
}

// 日付の期間を月単位にそろえる。12か月を超えるときは null（呼び出し側で既定の期間に戻す）。
export function toMonthRange(from: string, to: string, today: string) {
  const fromMonth = from.slice(0, 7)
  const toMonth = to.slice(0, 7)
  if (monthRangeError(fromMonth, toMonth)) return null
  return monthRange(fromMonth, toMonth, today)
}

export function dateRangeError(fromInput: string, toInput: string) {
  const from = parseDateInput(fromInput)
  const to = parseDateInput(toInput)
  if (!from) return '開始日を正しく入力してください（例：2026/11/01）'
  if (!to) return '終了日を正しく入力してください（例：2026/11/30）'
  if (from > to) return '終了日は開始日以降の日付にしてください'
  if (daysBetween(from, to) > 366) return '期間は366日以内で指定してください'
  return ''
}
