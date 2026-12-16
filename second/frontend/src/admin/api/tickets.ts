import type { TicketData } from '../../ticket/ticketPdf'
import { idPath, json, request } from './client'

const BASE = '/api/admin/tickets'

export type TicketStatusFilter = '' | 'none' | 'issued' | 'reissued' | 'voided'

export type AdminTicketListItem = {
  reservationNo: string
  status: string
  customerName: string
  movieTitle: string
  screen: string
  startAt: string
  paymentStatus: string
  ticketStatus: 'none' | 'issued' | 'reissued' | 'voided'
  issueCount: number
  lastIssuedAt: string
}

export type TicketVerifyResult = {
  seat?: string
  valid: boolean
  message: string
  ticket?: TicketData
}

// GET /api/admin/tickets
export function listTickets(filters: { page: number; date: string; q?: string; ticketStatus?: TicketStatusFilter }) {
  const params = new URLSearchParams({ page: String(filters.page), date: filters.date })
  if (filters.q) params.set('q', filters.q)
  if (filters.ticketStatus) params.set('ticketStatus', filters.ticketStatus)
  return request<{ items: AdminTicketListItem[]; total: number; pages: number; page: number }>(`${BASE}?${params}`)
}

// GET /api/admin/tickets/{reservationNo}
export function getTicket(reservationNo: string) {
  return request<TicketData>(idPath(BASE, reservationNo), { cache: 'no-store' })
}

// POST /api/admin/tickets/{reservationNo}/issue （有効な発券があれば再発券。理由必須）
export function issueTicket(reservationNo: string, reason: string, expectedIssueNo: string, seats: string[]) {
  return request<TicketData>(`${idPath(BASE, reservationNo)}/issue`, json('POST', { reason, expectedIssueNo, seats }))
}

// POST /api/admin/tickets/{reservationNo}/void
export function voidTicket(reservationNo: string, issueNo: string, reason: string) {
  return request<TicketData>(`${idPath(BASE, reservationNo)}/void`, json('POST', { issueNo, reason }))
}

// POST /api/admin/tickets/verify
export function verifyTicket(payload: string) {
  return request<TicketVerifyResult>(`${BASE}/verify`, json('POST', { payload }))
}

export function admitTicket(payload: string) {
  return request<TicketVerifyResult>(BASE + '/admit', json('POST', { payload }))
}
