import { idPath, request, json } from './client'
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
} from '../salesTypes'

const BASE = '/api/admin/sales'
export const SALES_PAGE_SIZE = 20

// 全APIで共通の絞り込み条件（期間・基準・映画・上映回）。
function filterParams(query: SalesFilterQuery) {
  const params = new URLSearchParams({ from: query.from, to: query.to, basis: query.basis })
  if (query.movieId) params.set('movieId', query.movieId)
  if (query.scheduleId) params.set('scheduleId', query.scheduleId)
  return params
}

// GET /api/admin/sales/summary
export function getSalesSummary(query: SalesFilterQuery, signal?: AbortSignal) {
  return request<SalesSummary>(`${BASE}/summary?${filterParams(query)}`, { signal })
}

// GET /api/admin/sales/trends
export function getSalesTrends(query: SalesFilterQuery & { interval: SalesInterval }, signal?: AbortSignal) {
  const params = filterParams(query)
  params.set('interval', query.interval)
  return request<SalesTrends>(`${BASE}/trends?${params}`, { signal })
}

// GET /api/admin/sales/breakdown
export function getSalesBreakdown<B extends SalesBreakdownBy>(query: SalesQuery, by: B, signal?: AbortSignal) {
  const params = filterParams(query)
  params.set('by', by)
  return request<SalesBreakdown<B>>(`${BASE}/breakdown?${params}`, { signal })
}

// GET /api/admin/sales/transactions
export function listSalesTransactions(query: SalesQuery, signal?: AbortSignal) {
  const params = filterParams(query)
  params.set('page', String(query.page))
  params.set('pageSize', String(SALES_PAGE_SIZE))
  if (query.reservationNo) params.set('reservationNo', query.reservationNo)
  return request<SalesTransactions>(`${BASE}/transactions?${params}`, { signal })
}

// GET /api/admin/sales/transactions/{reservationNo}
export function getSalesTransactionDetail(reservationNo: string, signal?: AbortSignal) {
  return request<SalesTransactionDetail>(idPath(`${BASE}/transactions`, reservationNo), { signal })
}

// GET /api/admin/sales/export.csv
// 表示中のタブと同じ内容を出力するCSVのURLを返す（ダウンロードリンク用で、ここでは通信しない）。
export function getSalesExportUrl(query: SalesQuery, view: SalesTab | 'trends') {
  const params = filterParams(query)
  params.set('view', view)
  if (view === 'trends') params.set('interval', query.interval)
  if (view === 'transactions' && query.reservationNo) params.set('reservationNo', query.reservationNo)
  return `${BASE}/export.csv?${params}`
}

export function updateSalesTargets(changes: Record<string, number | null>) {
  return request<void>(BASE + '/targets', json('PATCH', changes))
}
