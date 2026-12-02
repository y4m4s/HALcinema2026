import { useEffect, useId, useState } from 'react'
import { todayJst, formatJstDateTime } from '../format'
import type { Schedule } from '../schedules'
import { listSchedules } from '../api/schedules'
import { getScheduleSeats } from '../api/reservations'
import './TodayOperations.css'

type Showing = Schedule & { capacity: number; occupied: number; orders: number }
type StatusTone = 'now' | 'soon' | 'scheduled' | 'ended' | 'cancelled' | 'draft'

// 開始までこの時間以内なら「まもなく開始」とする（入場開始の目安）。
const STARTING_SOON_MS = 15 * 60 * 1000

// 上映の状態（ラベルと配色）を返す。中止・下書きは時刻より優先する。
function showingStatus(item: Showing, now: number): { label: string; tone: StatusTone } {
  if (item.status === 'cancelled') return { label: '中止', tone: 'cancelled' }
  if (item.status === 'draft') return { label: '下書き', tone: 'draft' }
  const start = Date.parse(item.startAt), end = Date.parse(item.endAt)
  if (end <= now) return { label: '終了', tone: 'ended' }
  if (start <= now) return { label: '上映中', tone: 'now' }
  if (start - now <= STARTING_SOON_MS) return { label: 'まもなく開始', tone: 'soon' }
  return { label: '上映予定', tone: 'scheduled' }
}

// 残席と販売率（整数演算で小数点以下を切り捨て）、満席かどうかを返す。
function seatLevel(item: Showing) {
  const left = Math.max(0, item.capacity - item.occupied)
  const rate = item.capacity > 0 ? Math.floor((item.occupied * 100) / item.capacity) : null
  return { left, rate, full: item.capacity > 0 && left === 0 }
}

function SeatSummary({ item }: { item: Showing }) {
  const { left, rate, full } = seatLevel(item)
  // 「残席」「販売率」はそれぞれ一覧の列になる（満席ラベルは販売率と同じ列に置き、空の列を作らない）
  return <span className={`today-operations__seats${full ? ' today-operations__seats--full' : ''}`}>
    <span>残席 {left}席</span>
    <span className="today-operations__rate-cell">販売率 <span className="today-operations__rate">{rate === null ? '—' : `${rate}%`}</span>
      {full && <span className="today-operations__seat-label">満席</span>}</span>
  </span>
}

function ShowingList({ items, now, compact = false }: { items: Showing[]; now: number; compact?: boolean }) {
  return <ul className={compact ? 'today-operations__preview' : 'today-operations__list'}>{items.map(item => {
    const time = <time dateTime={item.startAt}>{formatJstDateTime(item.startAt).slice(-5)}</time>
    const title = <a className="today-operations__title" href={`/admin/schedules/${item.id}/edit`}>{item.movieTitle}</a>
    if (compact) return <li key={item.id}>
      {time}{title}<span>{item.screenName}</span><SeatSummary item={item} />
    </li>
    const status = showingStatus(item, now)
    return <li key={item.id} className={status.tone === 'ended' ? 'is-ended' : undefined}>
      <div>{time}{title}</div>
      <span className={`admin-badge today-operations__badge today-operations__badge--${status.tone}`}>
        <span className="admin-badge__dot" aria-hidden="true" />{status.label}
      </span>
      <span className="today-operations__screen">{item.screenName}</span>
      {item.status === 'published'
        ? <span className="today-operations__booking"><span>予約 {item.orders}件</span><SeatSummary item={item} /></span>
        : <span className="today-operations__booking">—</span>}
    </li>
  })}</ul>
}

export function TodayOperations() {
  const [expanded, setExpanded] = useState(false)
  const listId = useId()
  const [now, setNow] = useState(() => new Date())
  const [revision, setRevision] = useState(0)
  const [items, setItems] = useState<Showing[] | null>(null)
  const [error, setError] = useState(false)
  // 最後にデータの取得に成功した時刻（失敗時は前回の時刻を残す）
  const [updatedAt, setUpdatedAt] = useState<string | null>(null)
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
    }))).then(list => {
      if (!active) return
      setItems(list.sort((a, b) => Date.parse(a.startAt) - Date.parse(b.startAt)))
      setUpdatedAt(new Date().toISOString())
      setError(false)
    })
      .catch(() => { if (active) setError(true) })
    return () => { active = false }
  }, [date, revision])
  const published = (items ?? []).filter(item => item.status === 'published')
  const upcoming = published.filter(item => Date.parse(item.startAt) > now.getTime())
  const sections = [
    { title: '上映中・これからの上映', items: published.filter(item => Date.parse(item.endAt) > now.getTime()) },
    { title: '中止・下書き', items: (items ?? []).filter(item => item.status !== 'published') },
    // 終了済みは直近に終わった回から見られるよう新しい順にする。
    { title: '終了済み', items: published.filter(item => Date.parse(item.endAt) <= now.getTime()).reverse() },
  ]
  return <section className="admin-card today-operations" aria-labelledby="today-title">
    <header><h2 id="today-title">今日の上映・予約</h2><span>{date.replaceAll('-', '/')}</span>
      {updatedAt && <span className="today-operations__updated">最終更新 <time dateTime={updatedAt}>{formatJstDateTime(updatedAt).slice(-5)}</time></span>}
      <button className="admin-btn admin-btn--secondary admin-btn--sm" onClick={() => { setNow(new Date()); setRevision(n => n + 1) }}>更新</button></header>
    {error ? <p role="alert">取得できませんでした。更新して再度お試しください。</p> : !items ? <p role="status">読み込み中…</p> : <>
      <dl className="today-operations__totals">{[
        ['本日の上映', published.length, '回'],
        ['本日分の予約', published.reduce((n, item) => n + item.orders, 0), '件'],
        ['開始前の残席', upcoming.reduce((n, item) => n + Math.max(0, item.capacity - item.occupied), 0), '席'],
        ['中止・下書き', items.length - published.length, '回'],
      ].map(([label, value, unit]) => <div key={label}><dt>{label}</dt><dd>{value}<small>{unit}</small></dd></div>)}</dl>
      {!items.length && <p>今日の上映は登録されていません。</p>}
      {!expanded && items.length > 0 && <div>
        <h3 className="today-operations__section-title">次の上映</h3>
        {upcoming.length ? <ShowingList items={upcoming.slice(0, 3)} now={now.getTime()} compact /> : <p className="today-operations__empty">この後に開始する上映はありません。</p>}
      </div>}
      <div id={listId} className="today-operations__expanded" hidden={!expanded}>
        {expanded && sections.filter(section => section.items.length > 0).map(section => <section key={section.title} aria-label={section.title}>
          <h3 className="today-operations__section-title">{section.title}（{section.items.length}回）</h3>
          <ShowingList items={section.items} now={now.getTime()} />
        </section>)}
      </div>
      <div className="today-operations__footer">
        {items.length > 0 && <button type="button" className="admin-btn admin-btn--secondary admin-btn--sm today-operations__toggle"
          aria-expanded={expanded} aria-controls={listId} onClick={() => setExpanded(value => !value)}>
          <svg className="today-operations__toggle-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
          {expanded ? '一覧を閉じる' : `上映一覧（${items.length}回）`}
        </button>}
        <a className="admin-btn admin-btn--secondary admin-btn--sm" href={`/admin/schedules?date=${date}`}>上映管理</a>
      </div>
    </>}
  </section>
}
