import { useEffect, useState } from 'react'
import { todayJst, formatJstDateTime } from '../format'
import { listSchedules, type Schedule } from '../schedules'
import { getScheduleSeats } from '../reservationApi'
import './TodayOperations.css'

type Showing = Schedule & { capacity: number; occupied: number; orders: number }
export function TodayOperations() {
  const [now, setNow] = useState(() => new Date())
  const [revision, setRevision] = useState(0)
  const [items, setItems] = useState<Showing[] | null>(null)
  const [error, setError] = useState(false)
  const date = todayJst(now)
  useEffect(() => {
    const timer = window.setInterval(() => { setNow(new Date()); setRevision(n => n + 1) }, 60000)
    return () => window.clearInterval(timer)
  }, [])
  useEffect(() => {
    let active = true
    listSchedules({ date }).then(list => Promise.all(list.map(async item => {
      const seats = item.status === 'published' ? await getScheduleSeats(item.id) : []
      const available = seats.filter(seat => seat.active)
      return { ...item, capacity: available.length, occupied: available.filter(seat => seat.reservationNo).length,
        orders: new Set(seats.filter(seat => seat.reservationNo).map(seat => seat.reservationNo)).size }
    }))).then(list => { if (active) { setItems(list.sort((a, b) => Date.parse(a.startAt) - Date.parse(b.startAt))); setError(false) } })
      .catch(() => { if (active) setError(true) })
    return () => { active = false }
  }, [date, revision])
  const published = (items ?? []).filter(item => item.status === 'published')
  const upcoming = published.filter(item => Date.parse(item.startAt) > now.getTime())
  return <section className="admin-card today-operations" aria-labelledby="today-title">
    <header><h2 id="today-title">今日の上映・予約</h2><span>{date.replaceAll('-', '/')}</span><button className="admin-btn admin-btn--secondary admin-btn--sm" onClick={() => { setNow(new Date()); setRevision(n => n + 1) }}>更新</button></header>
    {error ? <p role="alert">取得できませんでした。更新して再度お試しください。</p> : !items ? <p role="status">読み込み中…</p> : <>
      <dl className="today-operations__totals">{[
        ['上映予定', published.length, '回'],
        ['当日上映の予約', published.reduce((n, item) => n + item.orders, 0), '件'],
        ['開始前の残席', upcoming.reduce((n, item) => n + Math.max(0, item.capacity - item.occupied), 0), '席'],
        ['中止・下書き', items.length - published.length, '回'],
      ].map(([label, value, unit]) => <div key={label}><dt>{label}</dt><dd>{value}<small>{unit}</small></dd></div>)}</dl>
      {!items.length && <p>今日の上映は登録されていません。</p>}
      <ul>{items.map(item => {
        const start = Date.parse(item.startAt), end = Date.parse(item.endAt), time = now.getTime()
        const status = item.status === 'cancelled' ? '中止' : item.status === 'draft' ? '下書き' : end <= time ? '終了' : start <= time ? '上映中' : start - time <= 3600000 ? 'まもなく開始' : '上映予定'
        return <li key={item.id}><div><time dateTime={item.startAt}>{formatJstDateTime(item.startAt).slice(-5)}</time><strong>{item.movieTitle}</strong><span>{item.screenName}</span></div>
          <span className="admin-badge">{status}</span><span>{item.status === 'published' ? `予約 ${item.orders}件・残席 ${Math.max(0, item.capacity - item.occupied)}席` : '—'}</span>
          <a className="admin-link" href={`/admin/schedules/${item.id}/edit`}>上映詳細</a></li>
      })}</ul><a className="admin-link" href={`/admin/schedules?date=${date}`}>上映スケジュールを見る →</a>
    </>}
  </section>
}
