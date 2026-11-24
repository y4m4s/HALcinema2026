import { request } from './api'
import type {
  SalesBreakdown,
  SalesBreakdownBy,
  SalesFilterQuery,
  SalesInterval,
  SalesQuery,
  SalesSummary,
  SalesTab,
  SalesTransactionDetail,
  SalesTransactions,
  SalesTrends,
} from './salesTypes'

const BASE = '/api/admin/sales'
export const SALES_PAGE_SIZE = 20

// 全APIで共通の絞り込み条件（期間・基準・映画・上映回）。
function filterParams(query: SalesFilterQuery) {
  const params = new URLSearchParams({ from: query.from, to: query.to, basis: query.basis })
  if (query.movieId) params.set('movieId', query.movieId)
  if (query.scheduleId) params.set('scheduleId', query.scheduleId)
  return params
}

export function getSalesSummary(query: SalesFilterQuery, signal?: AbortSignal) {
  return request<SalesSummary>(`${BASE}/summary?${filterParams(query)}`, { signal })
}

export function getSalesTrends(query: SalesFilterQuery & { interval: SalesInterval }, signal?: AbortSignal) {
  const params = filterParams(query)
  params.set('interval', query.interval)
  return request<SalesTrends>(`${BASE}/trends?${params}`, { signal })
}

export function getSalesBreakdown<B extends SalesBreakdownBy>(query: SalesQuery, by: B, signal?: AbortSignal) {
  const params = filterParams(query)
  params.set('by', by)
  return request<SalesBreakdown<B>>(`${BASE}/breakdown?${params}`, { signal })
}

export function getSalesTransactions(query: SalesQuery, signal?: AbortSignal) {
  const params = filterParams(query)
  params.set('page', String(query.page))
  params.set('pageSize', String(SALES_PAGE_SIZE))
  if (query.reservationNo) params.set('reservationNo', query.reservationNo)
  return request<SalesTransactions>(`${BASE}/transactions?${params}`, { signal })
}

export function getSalesTransactionDetail(reservationNo: string, signal?: AbortSignal) {
  return request<SalesTransactionDetail>(`${BASE}/transactions/${encodeURIComponent(reservationNo)}`, { signal })
}

// 表示中のタブと同じ内容を出力するCSVのURL。
export function salesExportUrl(query: SalesQuery, view: SalesTab | 'trends') {
  const params = filterParams(query)
  params.set('view', view)
  if (view === 'trends') params.set('interval', query.interval)
  if (view === 'transactions' && query.reservationNo) params.set('reservationNo', query.reservationNo)
  return `${BASE}/export.csv?${params}`
}
