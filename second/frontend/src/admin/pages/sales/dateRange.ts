import { daysBetween, isValidDate } from '../../format.ts'

// 数字8桁、ハイフン・スラッシュ区切り、全角数字を受け付ける。
export function parseDateInput(input: string): string | null {
  const text = input.normalize('NFKC').trim()
  const match = /^(\d{4})(?:[-/](\d{1,2})[-/](\d{1,2})|(\d{2})(\d{2}))$/.exec(text)
  if (!match) return null
  const date = `${match[1]}-${(match[2] ?? match[4]).padStart(2, '0')}-${(match[3] ?? match[5]).padStart(2, '0')}`
  return isValidDate(date) ? date : null
}

// 月別推移の集計期間。終了日を含む月から数えて直近12か月（11か月前の月初〜終了日）。
// 最長でも366日以内に収まるため、APIの期間上限を超えない。
export function lastTwelveMonths(to: string) {
  const [year, month] = to.split('-').map(Number)
  const from = new Date(Date.UTC(year, month - 12, 1)).toISOString().slice(0, 10)
  return { from, to }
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
