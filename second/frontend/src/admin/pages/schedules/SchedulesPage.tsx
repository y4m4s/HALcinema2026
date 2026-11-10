import { useEffect, useState } from 'react'
import { AdminLayout } from '../../components/AdminLayout'
import { ScheduleBadge } from '../../components/ScheduleBadge'
import { ScheduleDeleteDialog } from '../../components/ScheduleDeleteDialog'
import { ScheduleTimeline } from '../../components/ScheduleTimeline'
import { takeFlashMessage } from '../../navigation'
import { deleteSchedule, getScheduleOptions, jstParts, listSchedules, SCHEDULE_STATUSES, type Schedule, type ScheduleOptions } from '../../schedules'

export function SchedulesPage() {
  const [date, setDate] = useState(() => new URLSearchParams(window.location.search).get('date') || '2026-05-12')
  const [view, setView] = useState<'timeline' | 'table'>('timeline')
  const [screenId, setScreenId] = useState('')
  const [query, setQuery] = useState('')
  const [status, setStatus] = useState('')
  const [order, setOrder] = useState('asc')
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
    const timer = window.setInterval(() => setNow(Date.now()), 30_000)
    return () => window.clearInterval(timer)
  }, [])

  useEffect(() => {
    let active = true
    Promise.all([listSchedules({ date, screenId, q: query, status, order }), getScheduleOptions()])
      .then(([schedules, opts]) => { if (active) { setItems(schedules); setOptions(opts); setLoading(false) } })
      .catch((err: unknown) => { if (active) { setError(err instanceof Error ? err.message : '読み込みに失敗しました'); setLoading(false) } })
    return () => { active = false }
  }, [date, screenId, query, status, order, reload])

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
    {message && <p className="admin-alert admin-alert--success" role="status">{message}</p>}
    {error && <div className="admin-alert admin-alert--error" role="alert">{error} <button className="admin-btn admin-btn--secondary admin-btn--sm" onClick={() => { setError(''); setLoading(true); setReload((v) => v + 1) }}>再読み込み</button></div>}
    <section className="admin-card schedule-filters" aria-label="上映回の絞り込み">
      <label className="admin-field">上映日（日本時間）<input className="admin-input" type="date" value={date} onChange={(e) => change(setDate, e.target.value)} /></label>
      <label className="admin-field">スクリーン<select className="admin-input" value={screenId} onChange={(e) => change(setScreenId, e.target.value)}><option value="">すべてのスクリーン</option>{options?.screens.map((screen) => <option key={screen.id} value={screen.id}>{screen.name}</option>)}</select></label>
      <label className="admin-field">映画タイトル<input className="admin-input" type="search" placeholder="タイトルで検索" value={query} onChange={(e) => change(setQuery, e.target.value)} /></label>
      <label className="admin-field">公開状態<select className="admin-input" value={status} onChange={(e) => change(setStatus, e.target.value)}><option value="">すべての状態</option>{SCHEDULE_STATUSES.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}</select></label>
      <label className="admin-field">開始時刻順<select className="admin-input" value={order} onChange={(e) => change(setOrder, e.target.value)}><option value="asc">早い順</option><option value="desc">遅い順</option></select></label>
    </section>
    <div className="schedule-view-controls"><div className="schedule-week" role="group" aria-label="上映日を選択">{Array.from({ length: 7 }, (_, i) => `2026-05-${12 + i}`).map((day) => <button key={day} className="admin-btn admin-btn--secondary" aria-pressed={date === day} onClick={() => change(setDate, day)}>5/{day.slice(-2)}（{'日月火水木金土'[new Date(`${day}T12:00:00+09:00`).getUTCDay()]}）</button>)}</div><div className="schedule-week" role="group" aria-label="表示形式"><button className="admin-btn admin-btn--secondary" aria-pressed={view === 'timeline'} onClick={() => setView('timeline')}>タイムライン</button><button className="admin-btn admin-btn--secondary" aria-pressed={view === 'table'} onClick={() => setView('table')}>一覧表</button></div></div>
    <p className="admin-field__hint">日付を指定して8スクリーンの上映回を確認できます。清掃・入れ替え時間：{options?.preparationMinutes ?? '…'}分。下書きもスクリーンを確保します。</p>
    {view === 'timeline' && date && !loading && !error && options && <ScheduleTimeline date={date} items={items} screens={options.screens.filter((screen) => !screenId || screen.id === screenId)} />}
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
            <td><p className="admin-table__name">{item.movieTitle}</p>{item.reservationCount > 0 && <p className="admin-field__hint">予約履歴あり</p>}</td>
            <td>{start.date}</td><td><time dateTime={item.startAt}>{start.time}</time></td><td><time dateTime={item.endAt}>{end.date !== start.date && `${end.date} `}{end.time}</time></td><td>{item.screenName}</td><td><ScheduleBadge status={item.status !== 'cancelled' && ended ? 'ended' : item.status} /></td>
            <td><div className="schedule-row-actions">{ended ? <span className="admin-field__hint">編集不可</span> : <a className="admin-btn admin-btn--secondary admin-btn--sm" href={`/admin/schedules/${item.id}/edit`} aria-label={`${item.movieTitle} ${start.time}を編集`}>編集</a>}<button className="admin-btn admin-btn--danger admin-btn--sm" disabled={locked || deleting !== null} title={reason} aria-label={`${item.movieTitle} ${start.time}を削除`} onClick={() => setDeleteTarget(item)}>{deleting === item.id ? '削除中…' : '削除'}</button></div>{reason && <p className="admin-field__hint">{reason}</p>}</td>
          </tr>
        })}</tbody>
      </table>}
    </div>
    {!loading && !error && <p className="admin-field__hint" role="status">全{items.length}件</p>}
    {deleteTarget && <ScheduleDeleteDialog item={deleteTarget} busy={deleting !== null} onCancel={() => setDeleteTarget(null)} onConfirm={() => void remove(deleteTarget)} />}
  </AdminLayout>
}
