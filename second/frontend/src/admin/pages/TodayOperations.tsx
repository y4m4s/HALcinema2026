import { useId, useState } from 'react'
import { formatJstDateTime } from '../format'
import { seatLevel, type Showing, type TodayShowings } from './dashboard/useTodayShowings'
import './TodayOperations.css'

// 「次の上映」に出す件数
const PREVIEW_COUNT = 5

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

function SeatSummary({ item }: { item: Showing }) {
  const { left, rate, full } = seatLevel(item)
  // 「残席」「販売率」はそれぞれ一覧の列になる（満席ラベルは販売率と同じ列に置き、空の列を作らない）
  return <span className={`today-operations__seats${full ? ' today-operations__seats--full' : ''}`}>
    <span>残席 {left}席</span>
    <span className="today-operations__rate-cell">
      {/* 混み具合をひと目で比べられるよう、販売率を横棒でも示す */}
      <span className="today-operations__bar" aria-hidden="true"><span style={{ width: `${rate ?? 0}%` }} /></span>
      販売率 <span className="today-operations__rate">{rate === null ? '—' : `${rate}%`}</span>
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

// 今日の上映一覧。集計の数字はダッシュボード上段のカードに出し、ここでは「次に何が始まるか」に絞る。
export function TodayOperations({ data }: { data: TodayShowings }) {
  const [expanded, setExpanded] = useState(false)
  const listId = useId()
  const { date, now, items, error, updatedAt, refresh } = data
  const published = (items ?? []).filter(item => item.status === 'published')
  const upcoming = published.filter(item => Date.parse(item.startAt) > now)
  const sections = [
    { title: '上映中・これからの上映', items: published.filter(item => Date.parse(item.endAt) > now) },
    { title: '中止・下書き', items: (items ?? []).filter(item => item.status !== 'published') },
    // 終了済みは直近に終わった回から見られるよう新しい順にする。
    { title: '終了済み', items: published.filter(item => Date.parse(item.endAt) <= now).reverse() },
  ]
  return <section className="admin-card today-operations" aria-labelledby="today-title">
    <header><h2 id="today-title">今日の上映</h2><span>{date.replaceAll('-', '/')}</span>
      {updatedAt && <span className="today-operations__updated">最終更新 <time dateTime={updatedAt}>{formatJstDateTime(updatedAt).slice(-5)}</time></span>}
      <button className="admin-btn admin-btn--secondary admin-btn--sm" onClick={refresh}>更新</button></header>
    {error ? <p role="alert">取得できませんでした。更新して再度お試しください。</p> : !items ? <p role="status">読み込み中…</p> : <>
      {!items.length && <p>今日の上映は登録されていません。</p>}
      {!expanded && items.length > 0 && <div>
        <h3 className="today-operations__section-title">次の上映</h3>
        {upcoming.length ? <ShowingList items={upcoming.slice(0, PREVIEW_COUNT)} now={now} compact /> : <p className="today-operations__empty">この後に開始する上映はありません。</p>}
      </div>}
      <div id={listId} className="today-operations__expanded" hidden={!expanded}>
        {expanded && sections.filter(section => section.items.length > 0).map(section => <section key={section.title} aria-label={section.title}>
          <h3 className="today-operations__section-title">{section.title}（{section.items.length}回）</h3>
          <ShowingList items={section.items} now={now} />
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
