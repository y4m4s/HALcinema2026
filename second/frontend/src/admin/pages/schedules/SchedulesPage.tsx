import { useEffect, useState } from 'react'
import { AdminLayout } from '../../components/AdminLayout'
import { ScheduleBadge } from '../../components/ScheduleBadge'
import { ScheduleDeleteDialog } from '../../components/ScheduleDeleteDialog'
import { ScheduleTimeline } from '../../components/ScheduleTimeline'
import { ScheduleWeekPicker } from '../../components/ScheduleWeekPicker'
import { Poster } from '../../components/Poster'
import { takeFlashMessage } from '../../navigation'
import { deleteSchedule, getScheduleOptions, jstParts, listSchedules, todayJST, rangeLabel, weekFromDate, type Schedule, type ScheduleOptions } from '../../schedules'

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
  const [deleting, setDeleting] = useState<number | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<Schedule | null>(null)
  const [now, setNow] = useState(() => Date.now())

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
  const remove = async (item: Schedule) => {
    if (deleting) return
    setDeleting(item.id); setError(''); setMessage('')
    try {
      await deleteSchedule(item.id)
      setMessage('上映回を削除しました。'); setLoading(true); setReload((v) => v + 1)
    } catch (err) { setError(err instanceof Error ? err.message : '削除に失敗しました') }
    finally { setDeleting(null) }
    setDeleteTarget(null)
  }
  return <AdminLayout active="schedules" eyebrow="ADMIN / SCHEDULES" title="上映スケジュール管理" actions={
    <a className="admin-btn admin-btn--primary" href={`/admin/schedules/new?date=${encodeURIComponent(date)}`}>＋ 上映回を登録</a>
  }>
    {message && <div className="schedule-toast" role="status">
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="1.5"/><path d="m8 12 3 3 5-6" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/></svg>
      <span>{message}</span>
      <button type="button" aria-label="通知を閉じる" onClick={() => setMessage('')}>×</button>
    </div>}
    {error && <div className="admin-alert admin-alert--error" role="alert">{error} <button className="admin-btn admin-btn--secondary admin-btn--sm" onClick={() => { setError(''); setLoading(true); setReload((v) => v + 1) }}>再読み込み</button></div>}
    <section className="admin-card schedule-filters schedule-filters--simple" aria-label="上映回の絞り込み">
      <label className="admin-field schedule-title-search"><span className="admin-field__label">映画タイトル</span><input className="admin-input" type="search" placeholder="映画タイトルで検索" value={query} onChange={(e) => change(setQuery, e.target.value)} /></label>
      <div className="admin-field"><span className="admin-field__label" id="schedule-week-label">表示する週（日本時間）</span>
        <button type="button" className="schedule-range-trigger" aria-labelledby="schedule-week-label schedule-week-value" aria-haspopup="dialog" aria-expanded={calendarOpen} onClick={() => setCalendarOpen(true)}>
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true"><rect x="3" y="5" width="18" height="16" rx="3" stroke="currentColor" strokeWidth="1.5"/><path d="M3 10h18M8 3v4M16 3v4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"/></svg>
          <span id="schedule-week-value">{rangeLabel(weekStart)}</span><span className="schedule-range-trigger__badge">7日間</span>
        </button>
      </div>
    </section>
    <div className="schedule-view-controls">
      <div className="schedule-controls-heading">
        <div className="schedule-date-heading"><span>上映日</span><small>日付タブで1日ずつ切り替え</small></div>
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
    {view === 'timeline' && date && !loading && !error && options && <ScheduleTimeline date={date} items={items} screens={options.screens} />}
    <div className="admin-card admin-table-wrap" aria-busy={loading} hidden={view === 'timeline' && Boolean(date) && !loading && !error}>
      {loading ? <p className="admin-state" role="status">読み込み中…</p> : !error && items.length === 0 ? <p className="admin-state">条件に一致する上映回はありません。</p> : !error && <table className="admin-table schedule-table">
        <caption className="admin-visually-hidden">{date || '全日'}の上映スケジュール</caption>
        <thead><tr><th scope="col">映画タイトル</th><th scope="col">上映日</th><th scope="col">開始</th><th scope="col">終了予定</th><th scope="col">スクリーン</th><th scope="col">公開状態</th><th scope="col">操作</th></tr></thead>
        <tbody>{items.map((item) => {
          const start = jstParts(item.startAt), end = jstParts(item.endAt)
          const ended = new Date(item.endAt).getTime() <= now
          const locked = ended || item.status === 'cancelled' || item.reservationCount > 0
          const reason = ended ? '終了済みのため削除できません' : item.status === 'cancelled' ? '中止履歴を保持します' : item.reservationCount > 0 ? '予約履歴があるため削除できません' : undefined
          return <tr key={item.id}>
            <td><div className="schedule-movie-cell"><Poster url={item.moviePosterUrl} title={item.movieTitle} size="md" /><div><p className="admin-table__name">{item.movieTitle}</p>{item.reservationCount > 0 && <p className="admin-field__hint">予約履歴あり</p>}</div></div></td>
            <td>{start.date}</td><td><time dateTime={item.startAt}>{start.time}</time></td><td><time dateTime={item.endAt}>{end.date !== start.date && `${end.date} `}{end.time}</time></td><td>{item.screenName}</td><td><ScheduleBadge status={item.status !== 'cancelled' && ended ? 'ended' : item.status} /></td>
            <td><div className="schedule-row-actions">{ended ? <span className="admin-field__hint">編集不可</span> : <a className="admin-btn admin-btn--secondary admin-btn--sm" href={`/admin/schedules/${item.id}/edit`} aria-label={`${item.movieTitle} ${start.time}を編集`}>編集</a>}<button className="admin-btn admin-btn--danger admin-btn--sm" disabled={locked || deleting !== null} title={reason} aria-label={`${item.movieTitle} ${start.time}を削除`} onClick={() => setDeleteTarget(item)}>{deleting === item.id ? '削除中…' : '削除'}</button></div>{reason && <p className="admin-field__hint">{reason}</p>}</td>
          </tr>
        })}</tbody>
      </table>}
    </div>
    {!loading && !error && <p className="admin-field__hint" role="status">全{items.length}件</p>}
    {calendarOpen && <ScheduleWeekPicker startDate={weekStart} onClose={() => setCalendarOpen(false)} onApply={(start) => { setWeekStart(start); change(setDate, start); setCalendarOpen(false) }} />}
    {deleteTarget && <ScheduleDeleteDialog item={deleteTarget} busy={deleting !== null} onCancel={() => setDeleteTarget(null)} onConfirm={() => void remove(deleteTarget)} />}
  </AdminLayout>
}
