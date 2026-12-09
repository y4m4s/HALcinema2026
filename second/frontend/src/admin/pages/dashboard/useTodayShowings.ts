import { useCallback, useEffect, useState } from 'react'
import { getScheduleSeats } from '../../api/reservations'
import { listSchedules } from '../../api/schedules'
import { todayJst } from '../../format'
import type { Schedule } from '../../schedules'

// 今日の上映回に、座席数・販売済み席数・予約件数を付けたもの
export type Showing = Schedule & { capacity: number; occupied: number; orders: number }

export type TodayShowings = {
  date: string
  now: number
  items: Showing[] | null
  error: boolean
  // 最後にデータの取得に成功した時刻（失敗時は前回の時刻を残す）
  updatedAt: string | null
  refresh: () => void
}

// 残席と販売率（整数演算で小数点以下を切り捨て）、満席かどうかを返す。
export function seatLevel(item: Pick<Showing, 'capacity' | 'occupied'>) {
  const left = Math.max(0, item.capacity - item.occupied)
  const rate = item.capacity > 0 ? Math.floor((item.occupied * 100) / item.capacity) : null
  return { left, rate, full: item.capacity > 0 && left === 0 }
}

// 今日の上映回と座席の状況。1分ごとと「更新」で読み直す。
// ダッシュボードの集計カードと上映一覧で同じデータを使い、表示の食い違いを防ぐ。
export function useTodayShowings(): TodayShowings {
  const [now, setNow] = useState(() => new Date())
  const [revision, setRevision] = useState(0)
  const [items, setItems] = useState<Showing[] | null>(null)
  const [error, setError] = useState(false)
  const [updatedAt, setUpdatedAt] = useState<string | null>(null)
  const date = todayJst(now)

  const refresh = useCallback(() => {
    setNow(new Date())
    setRevision((n) => n + 1)
  }, [])

  useEffect(() => {
    const timer = window.setInterval(refresh, 60000)
    return () => window.clearInterval(timer)
  }, [refresh])

  useEffect(() => {
    let active = true
    listSchedules({ date })
      .then((list) =>
        Promise.all(
          list.map(async (item) => {
            const seats = item.status === 'published' ? await getScheduleSeats(item.id) : []
            const available = seats.filter((seat) => seat.active)
            return {
              ...item,
              capacity: available.length,
              occupied: available.filter((seat) => seat.reservationNo).length,
              orders: new Set(seats.filter((seat) => seat.reservationNo).map((seat) => seat.reservationNo)).size,
            }
          }),
        ),
      )
      .then((list) => {
        if (!active) return
        setItems(list.sort((a, b) => Date.parse(a.startAt) - Date.parse(b.startAt)))
        setUpdatedAt(new Date().toISOString())
        setError(false)
      })
      .catch(() => {
        if (active) setError(true)
      })
    return () => {
      active = false
    }
  }, [date, revision])

  return { date, now: now.getTime(), items, error, updatedAt, refresh }
}
