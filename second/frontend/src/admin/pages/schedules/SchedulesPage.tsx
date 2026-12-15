import { useEffect, useRef, useState } from 'react'
import { AdminLayout } from '../../components/AdminLayout'
import { ScheduleBadge } from '../../components/ScheduleBadge'
import { ScheduleNotesBadge } from '../../components/ScheduleNotesBadge'
import { ScheduleTimeline } from '../../components/ScheduleTimeline'
import { ScheduleWeekPicker } from '../../components/ScheduleWeekPicker'
import { Poster } from '../../components/Poster'
import { ADMIN_SCREEN_NAMES } from '../../constants'
import { takeFlashMessage } from '../../navigation'
import { jstParts, todayJST, rangeLabel, weekFromDate, type Schedule, type ScheduleOptions } from '../../schedules'
import { getScheduleOptions, listSchedules } from '../../api/schedules'
import './schedules.css'

export function SchedulesPage() {
  const [date, setDate] = useState(() => {
    const requested = new URLSearchParams(window.location.search).get('date') || ''
    return /^\d{4}-\d{2}-\d{2}$/.test(requested) && jstParts(`${requested}T00:00:00+09:00`).date === requested ? requested : todayJST()
  })
  const [view, setView] = useState<'timeline' | 'table'>('timeline')
  const [weekStart, setWeekStart] = useState(date)
  const [calendarOpen, setCalendarOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [items, setItems] = useState<Schedule[]>([])
  const [options, setOptions] = useState<ScheduleOptions | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [message, setMessage] = useState(() => takeFlashMessage())
  const [reload, setReload] = useState(0)
  const [now, setNow] = useState(() => Date.now())
  const registerRef = useRef<HTMLAnchorElement>(null)
  const [showRegister, setShowRegister] = useState(false)

  useEffect(() => {
    const link = registerRef.current
    if (!link) return
    const observer = new IntersectionObserver(([entry]) => {
      setShowRegister(!entry.isIntersecting && entry.boundingClientRect.bottom <= 0)
    })
    observer.observe(link)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    if (!message) return
    const timer = window.setTimeout(() => setMessage(''), 3000)
    return () => window.clearTimeout(timer)
  }, [message])

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000)
    return () => window.clearInterval(timer)
  }, [])

  useEffect(() => {
    let active = true
    Promise.all([listSchedules({ date, q: query, order: 'asc' }), getScheduleOptions()])
      .then(([schedules, opts]) => { if (active) { setItems(schedules); setOptions(opts); setLoading(false) } })
      .catch((err: unknown) => { if (active) { setError(err instanceof Error ? err.message : '読み込みに失敗しました'); setLoading(false) } })
    return () => { active = false }
  }, [date, query, reload])

  const change = (setter: (value: string) => void, value: string) => {
    if (setter === setDate && value === date) return
    setter(value); setLoading(true); setError('')
  }
  const registerUrl = `/admin/schedules/new?date=${encodeURIComponent(date)}`
  const heading = <div className="timeline-heading">
    <h2>上映スケジュール</h2>
    <span role="status">{date.replaceAll('-', '/')} · {loading ? '読み込み中…' : `全${items.length}件`}</span>
    <a className="admin-btn admin-btn--primary schedule-register" href={registerUrl} aria-hidden={!showRegister}>＋ 上映回を登録</a>
  </div>
  return <AdminLayout active="schedules" eyebrow="ADMIN / SCHEDULES" title={ADMIN_SCREEN_NAMES.schedules} actions={
    <a ref={registerRef} className="admin-btn admin-btn--primary" href={registerUrl}>＋ 上映回を登録</a>
  }>
    {message && <div className="schedule-toast" role="status">
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="1.5"/><path d="m8 12 3 3 5-6" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/></svg>
      <span>{message}</span>
      <button type="button" aria-label="通知を閉じる" onClick={() => setMessage('')}>×</button>
    </div>}
    {error && <div className="admin-alert admin-alert--error" role="alert">{error} <button className="admin-btn admin-btn--secondary admin-btn--sm" onClick={() => { setError(''); setLoading(true); setReload((v) => v + 1) }}>再読み込み</button></div>}
    <section className="admin-card schedule-filters schedule-filters--simple" aria-label="上映回の絞り込み">
      <label className="admin-field schedule-title-search"><span className="admin-field__label">映画タイトル</span><input className="admin-input" type="search" placeholder="映画タイトルで検索" value={query} onChange={(e) => change(setQuery, e.target.value)} /></label>
      <div className="admin-field"><span className="admin-field__label" id="schedule-week-label">表示する週</span>
        <button type="button" className="schedule-range-trigger" aria-labelledby="schedule-week-label schedule-week-value" aria-haspopup="dialog" aria-expanded={calendarOpen} onClick={() => setCalendarOpen(true)}>
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true"><rect x="3" y="5" width="18" height="16" rx="3" stroke="currentColor" strokeWidth="1.5"/><path d="M3 10h18M8 3v4M16 3v4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"/></svg>
          <span id="schedule-week-value">{rangeLabel(weekStart)}</span><span className="schedule-range-trigger__badge">7日間</span>
        </button>
      </div>
    </section>
    <div className="schedule-view-controls">
      <div className="schedule-controls-heading">
        <div className="schedule-date-heading"><span>上映日</span></div>
        <div className="schedule-view-switch" role="group" aria-label="表示形式">
          <span className="schedule-view-label">表示</span>
          <div className="schedule-view-segments">
            <button type="button" aria-pressed={view === 'timeline'} onClick={() => setView('timeline')}>
              <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M2 2v12M5 4h8M5 8h5M5 12h7" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" /></svg>
              タイムライン
            </button>
            <button type="button" aria-pressed={view === 'table'} onClick={() => setView('table')}>
              <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true"><rect x="2" y="2" width="12" height="12" rx="1.5" stroke="currentColor" strokeWidth="1.5" /><path d="M2 6h12M2 10h12M6 2v12" stroke="currentColor" /></svg>
              一覧表
            </button>
          </div>
        </div>
      </div>
      <div className="schedule-week" role="group" aria-label="上映日を選択">
        {weekFromDate(weekStart).map((day) => <button type="button" key={day.date} className="schedule-date-tab" aria-label={day.label} aria-pressed={date === day.date} onClick={() => change(setDate, day.date)}>
          <span className="schedule-date-tab__day">{Number(day.date.slice(5, 7))}/{Number(day.date.slice(8))}</span>
          <span className="schedule-date-tab__weekday">{day.date === jstParts(new Date(now)).date ? '今日' : day.label.slice(day.label.indexOf('（') + 1, -1) + '曜日'}</span>
        </button>)}
      </div>
    </div>
    {view === 'timeline' && date && !loading && !error && options && <ScheduleTimeline heading={heading} date={date} items={items} screens={options.screens} />}
    {view === 'table' && !error && <div className="timeline-sticky-header schedule-table-heading">{heading}</div>}
    <div className="admin-card admin-table-wrap" aria-busy={loading} hidden={view === 'timeline' && Boolean(date) && !loading && !error}>
      {loading ? <p className="admin-state" role="status">読み込み中…</p> : !error && items.length === 0 ? <p className="admin-state">条件に一致する上映回はありません。</p> : !error && <table className="admin-table schedule-table">
        <caption className="admin-visually-hidden">{date || '全日'}の上映スケジュール</caption>
        <thead><tr><th scope="col">映画タイトル</th><th scope="col">上映日</th><th scope="col">開始</th><th scope="col">終了予定</th><th scope="col">スクリーン</th><th scope="col">公開状態</th></tr></thead>
        <tbody>{items.map((item) => {
          const start = jstParts(item.startAt), end = jstParts(item.endAt)
          const ended = new Date(item.endAt).getTime() <= now
          return <tr key={item.id} className="schedule-edit-row">
            <td><div className="schedule-movie-cell"><Poster url={item.moviePosterUrl} title={item.movieTitle} size="md" /><div><a className="admin-table__name schedule-row-link" href={`/admin/schedules/${item.id}/edit`} title={item.movieTitle} aria-label={`${item.movieTitle} ${start.time}の上映回を開く`}>{item.movieTitle}</a>{item.reservationCount > 0 && <p className="admin-field__hint">{item.hasActiveReservations ? '予約あり（仮押さえ含む）' : '予約履歴あり'}</p>}</div></div></td>
            <td data-label="上映日">{start.date}</td><td data-label="開始"><time dateTime={item.startAt}>{start.time}</time></td><td data-label="終了予定"><time dateTime={item.endAt}>{end.date !== start.date && `${end.date} `}{end.time}</time></td><td data-label="スクリーン">{item.screenName}</td><td><div className="schedule-row-status"><div className="schedule-show-badges"><ScheduleBadge status={item.status !== 'cancelled' && ended ? 'ended' : item.status} /><ScheduleNotesBadge notes={item.notes} /></div><span className="schedule-row-chevron" aria-hidden="true">›</span></div></td>
          </tr>
        })}</tbody>
      </table>}
    </div>
    {calendarOpen && <ScheduleWeekPicker startDate={weekStart} onClose={() => setCalendarOpen(false)} onApply={(start) => { setWeekStart(start); change(setDate, start); setCalendarOpen(false) }} />}
  </AdminLayout>
}
