// 売上管理（/admin/sales）の型。バックエンド sales_store.go の応答に合わせる。

export type SalesBasis = 'purchase' | 'screening'
export type SalesInterval = 'day' | 'month'
export type SalesTab = 'movie' | 'schedule' | 'ticket-type' | 'payment-method' | 'discount' | 'transactions'
export type SalesBreakdownBy = Exclude<SalesTab, 'transactions'>

// 画面の状態。すべて URL のクエリと1対1で対応させる。
export type SalesQuery = {
  from: string
  to: string
  basis: SalesBasis
  movieId: string
  scheduleId: string
  tab: SalesTab
  interval: SalesInterval
  reservationNo: string
  page: number
}

// 全APIで共通の絞り込み条件
export type SalesFilterQuery = Pick<SalesQuery, 'from' | 'to' | 'basis' | 'movieId' | 'scheduleId'>

export type SalesMeta = {
  from: string
  to: string
  basis: SalesBasis
  timezone: string
  generatedAt: string
}

export type SalesTotals = {
  sales: number
  tickets: number
  reservations: number
}

export type SalesSummary = SalesMeta & {
  current: SalesTotals
  previous: SalesTotals
  previousFrom: string
  previousTo: string
  availablePeriod: { from: string; to: string } | null
}

export type SalesTrendPoint = {
  target?: number
  previous: SalesTotals
  lastYear?: SalesTotals
  period: string
  sales: number
  tickets: number
  reservations: number
}

export type SalesTrends = SalesMeta & {
  interval: SalesInterval
  points: SalesTrendPoint[]
}

export type SalesMovieRow = {
  movieId: string
  title: string
  sales: number
  tickets: number
  reservations: number
  schedules: number
}

export type SalesScheduleRow = {
  scheduleId: number
  movieId: string
  title: string
  startAt: string
  screenName: string
  sales: number
  tickets: number
  reservations: number
  soldSeats: number
  capacity: number
}

export type SalesTicketTypeRow = {
  ticketTypeId: number
  name: string
  tickets: number
  subtotal: number
  reservations: number
}

export type SalesPaymentMethodRow = {
  paymentMethodId: string
  name: string
  payments: number
  sales: number
}

export type SalesDiscountRow = {
  kind: 'coupon' | 'surcharge' | 'serviceDay'
  label: string
  count: number
  unit: string
  amount: number
}

export type SalesBreakdownRows = {
  movie: SalesMovieRow[]
  schedule: SalesScheduleRow[]
  'ticket-type': SalesTicketTypeRow[]
  'payment-method': SalesPaymentMethodRow[]
  discount: SalesDiscountRow[]
}

export type SalesBreakdown<B extends SalesBreakdownBy = SalesBreakdownBy> = SalesMeta & {
  by: B
  rows: SalesBreakdownRows[B]
}

export type SalesTransaction = {
  reservationNo: string
  paidAt: string
  startAt: string
  movieId: string
  movieTitle: string
  screenName: string
  tickets: number
  amount: number
  paymentMethods: string
}

export type SalesTransactions = SalesMeta & {
  total: number
  page: number
  pageSize: number
  rows: SalesTransaction[]
}

export type SalesTransactionDetail = {
  reservationNo: string
  reservationStatus: string
  movieId: string
  movieTitle: string
  startAt: string
  endAt: string
  screenName: string
  seats: string[]
  lines: { ticketType: string; quantity: number; unitPrice: number; subtotal: number }[]
  ticketSubtotal: number
  surchargeUnitPrice: number
  surchargeTotal: number
  couponName: string
  discountAmount: number
  total: number
  payments: { method: string; amount: number; status: string; paidAt: string }[]
}
