export type ReservationStatus = 'pending' | 'confirmed' | 'cancelled' | 'used' | 'expired'

export type AdminSchedule = {
  id: number
  movieId: string
  movieTitle: string
  screenId: string
  screenName: string
  startAt: string
  endAt: string
}

export type AdminSeat = {
  id: number
  code: string
  active: boolean
  reservationNo: string
  reservationStatus: string
}

export type AdminReservation = {
  reservationNo: string
  scheduleId: number
  seatLocked?: boolean
  status: ReservationStatus
  customer: { name: string; nameKana: string; email: string; tel: string }
  movieTitle: string
  screenName: string
  startAt: string
  createdAt: string
  paymentMethod: string
  paymentStatus: string
  amount: number
  seats: string[]
  tickets?: { code: string; name: string; count: number; price: number }[]
}

export type ReservationMeta = {
  schedules: AdminSchedule[]
  screens: { id: string; name: string }[]
  ticketTypes: { code: string; name: string; price: number; requiredSeats: number }[]
  paymentMethods: { code: string; name: string }[]
}

export type ReservationCreate = {
  movieId: string
  screen: string
  start: string
  end: string
  date: string
  seats: string[]
  tickets: Record<string, number>
  couponCode: string
  paymentMethod: string
  customer: AdminReservation['customer']
}

export type ReservationUpdate = {
  customer: AdminReservation['customer']
  seats?: string[]
  status: ReservationStatus
}
