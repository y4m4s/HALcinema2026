import { useCallback, useEffect, useState } from 'react'
import { AdminApiError } from '../../api/client'
import { addDays, daysBetween, isValidDate, todayJst, weekdayOf } from '../../format'
import type { SalesBasis, SalesInterval, SalesQuery, SalesTab } from '../../salesTypes'
import { recentMonths, toMonthRange } from './dateRange'

const SALES_PATH = '/admin/sales'
const MAX_RANGE_DAYS = 366

export const SALES_TABS: { value: SalesTab; label: string }[] = [
  { value: 'movie', label: '映画別' },
  { value: 'schedule', label: '上映回別' },
  { value: 'ticket-type', label: '券種別' },
  { value: 'payment-method', label: '支払い方法別' },
  { value: 'discount', label: '割引・追加料金' },
  { value: 'transactions', label: '明細' },
]

const TAB_VALUES = SALES_TABS.map((tab) => tab.value)

export type SalesPreset = 'today' | 'week' | 'month' | 'lastMonth'

export const SALES_PRESETS: { value: SalesPreset; label: string }[] = [
  { value: 'today', label: '今日' },
  { value: 'week', label: '今週' },
  { value: 'month', label: '今月' },
  { value: 'lastMonth', label: '先月' },
]

// 期間のプリセット（日本時間の今日を基準にする。週は月曜始まり）。
export function presetRange(preset: SalesPreset, today = todayJst()) {
  switch (preset) {
    case 'today':
      return { from: today, to: today }
    case 'week':
      return { from: addDays(today, -((weekdayOf(today) + 6) % 7)), to: today }
    case 'month':
      return { from: `${today.slice(0, 7)}-01`, to: today }
    case 'lastMonth': {
      const lastDay = addDays(`${today.slice(0, 7)}-01`, -1)
      return { from: `${lastDay.slice(0, 7)}-01`, to: lastDay }
    }
  }
}

// 月別表示の期間プリセット（今月を含む直近nか月）。
export const SALES_MONTH_PRESETS: { months: number; label: string }[] = [
  { months: 1, label: '今月' },
  { months: 3, label: '3か月' },
  { months: 6, label: '6か月' },
  { months: 12, label: '1年' },
]

// 月別表示の既定の期間（直近1年）
export const DEFAULT_MONTH_PRESET = 12

export function activeMonthPreset(query: Pick<SalesQuery, 'from' | 'to'>): number | null {
  const today = todayJst()
  return SALES_MONTH_PRESETS.find(({ months }) => {
    const range = recentMonths(months, today)
    return range.from === query.from && range.to === query.to
  })?.months ?? null
}

// 集計単位を切り替えたときの期間。月別は直近1年、日別は今月から始める。
export function rangeForInterval(interval: SalesInterval) {
  return interval === 'month' ? recentMonths(DEFAULT_MONTH_PRESET, todayJst()) : presetRange('month')
}

// 月別では期間を月単位（開始月の1日〜終了月の末日）にそろえる。そろえられないときは直近1年に戻す。
function alignToInterval<T extends Pick<SalesQuery, 'from' | 'to' | 'interval'>>(query: T): T {
  if (query.interval !== 'month') return query
  const today = todayJst()
  return { ...query, ...(toMonthRange(query.from, query.to, today) ?? recentMonths(DEFAULT_MONTH_PRESET, today)) }
}

export function activePreset(query: Pick<SalesQuery, 'from' | 'to'>): SalesPreset | null {
  const today = todayJst()
  return SALES_PRESETS.find(({ value }) => {
    const range = presetRange(value, today)
    return range.from === query.from && range.to === query.to
  })?.value ?? null
}

export function isValidRange(from: string, to: string) {
  return isValidDate(from) && isValidDate(to) && from <= to && daysBetween(from, to) <= MAX_RANGE_DAYS
}

// URL のクエリから画面の状態を作る。不正な値は既定値に戻す。
export function readSalesQuery(search: string): SalesQuery {
  const params = new URLSearchParams(search)
  const interval: SalesInterval = params.get('interval') === 'month' ? 'month' : 'day'
  let from = params.get('from') ?? ''
  let to = params.get('to') ?? ''
  if (!isValidRange(from, to)) {
    const fallback = rangeForInterval(interval)
    from = fallback.from
    to = fallback.to
  }
  const basis: SalesBasis = params.get('basis') === 'screening' ? 'screening' : 'purchase'
  const tabParam = params.get('tab') as SalesTab | null
  const tab: SalesTab = tabParam && TAB_VALUES.includes(tabParam) ? tabParam : 'movie'
  const scheduleId = params.get('schedule') ?? ''
  const page = Number(params.get('page'))
  const reservationNo = (params.get('q') ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 11)

  return alignToInterval({
    from,
    to,
    basis,
    movieId: (params.get('movie') ?? '').slice(0, 32),
    scheduleId: /^[1-9]\d{0,9}$/.test(scheduleId) ? scheduleId : '',
    tab,
    interval,
    reservationNo,
    page: Number.isInteger(page) && page > 0 ? page : 1,
  })
}

// 既定値の項目はクエリに含めず、URLを短く保つ。
export function salesQueryToSearch(query: SalesQuery) {
  const params = new URLSearchParams({ from: query.from, to: query.to })
  if (query.basis !== 'purchase') params.set('basis', query.basis)
  if (query.movieId) params.set('movie', query.movieId)
  if (query.scheduleId) params.set('schedule', query.scheduleId)
  if (query.tab !== 'movie') params.set('tab', query.tab)
  if (query.interval !== 'day') params.set('interval', query.interval)
  if (query.reservationNo) params.set('q', query.reservationNo)
  if (query.page > 1) params.set('page', String(query.page))
  return `?${params}`
}

// 画面の状態を URL と同期する。再読み込み・戻る/進む・URL共有で同じ表示を再現できる。
export function useSalesQuery() {
  const [query, setQuery] = useState(() => readSalesQuery(window.location.search))

  useEffect(() => {
    const onPopState = () => {
      if (window.location.pathname.replace(/\/+$/, '') === SALES_PATH) setQuery(readSalesQuery(window.location.search))
    }
    window.addEventListener('popstate', onPopState)
    return () => window.removeEventListener('popstate', onPopState)
  }, [])

  // 条件を変えたらページ番号は1に戻す（page を明示したときを除く）。
  const update = useCallback(
    (patch: Partial<SalesQuery>) => {
      const next = alignToInterval<SalesQuery>({ ...query, page: 1, ...patch })
      const search = salesQueryToSearch(next)
      if (search !== window.location.search) window.history.pushState({}, '', `${SALES_PATH}${search}`)
      setQuery(next)
    },
    [query],
  )

  return { query, update }
}

export type SalesResource<T> = { kind: 'loading' } | { kind: 'error'; message: string } | { kind: 'ready'; data: T }

// 条件が変わるたびに読み込み直す。古い条件の応答は中断して捨て、新しい条件の結果を上書きしないようにする。
// fetcher はモジュール直下で定義した関数を渡す（毎回作り直すと無限に読み込むため）。
export function useSalesResource<T, A>(fetcher: (args: A, signal: AbortSignal) => Promise<T>, args: A, enabled = true) {
  const [reloadKey, setReloadKey] = useState(0)
  const [result, setResult] = useState<{ args: A; reloadKey: number; state: SalesResource<T> } | null>(null)

  useEffect(() => {
    if (!enabled) return
    const controller = new AbortController()
    fetcher(args, controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) setResult({ args, reloadKey, state: { kind: 'ready', data } })
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return
        const message = error instanceof AdminApiError ? error.message : '売上情報を読み込めませんでした。'
        setResult({ args, reloadKey, state: { kind: 'error', message } })
      })
    return () => controller.abort()
  }, [fetcher, args, reloadKey, enabled])

  const state: SalesResource<T> =
    result && result.args === args && result.reloadKey === reloadKey ? result.state : { kind: 'loading' }
  const retry = useCallback(() => setReloadKey((key) => key + 1), [])
  return { state, retry }
}
