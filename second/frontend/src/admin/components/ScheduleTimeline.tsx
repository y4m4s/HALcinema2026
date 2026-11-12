import { useRef } from 'react'
import { jstParts, type Schedule, type Screen } from '../schedules'
import { ScheduleBadge } from './ScheduleBadge'
import { ScheduleNotesBadge } from './ScheduleNotesBadge'
import { Poster } from './Poster'

export function ScheduleTimeline({ date, items, screens }: { date: string; items: Schedule[]; screens: Screen[] }) {
  const axisRef = useRef<HTMLDivElement>(null)
  const midnight = Date.parse(`${date}T00:00:00+09:00`)
  const minute = (value: string) => (Date.parse(value) - midnight) / 60_000
  const first = Math.min(9 * 60, ...items.map((item) => minute(item.startAt)))
  const last = Math.max(22 * 60, ...items.map((item) => minute(item.endAt)))
  const start = Math.floor(first / 60) * 60
  const end = Math.ceil(last / 60) * 60
  const scale = 1.8
  const ticks = Array.from({ length: (end - start) / 60 + 1 }, (_, i) => start + i * 60)
  return <section className="admin-card timeline" aria-label={`${date}のスクリーン別タイムライン`}>
    <div className="timeline-sticky-header">
      <div className="timeline-heading"><h2>上映スケジュール</h2><span>{date}（日本時間）</span></div>
      <div className="timeline-axis-viewport" ref={axisRef}><div style={{ minWidth: `calc(var(--timeline-label-width, 160px) + ${(end - start) * scale}px)` }}>
      <div className="timeline-row timeline-axis"><div className="timeline-label">スクリーン</div><div className="timeline-track" style={{ width: (end - start) * scale }}>{ticks.map((tick) => <span className="timeline-tick" key={tick} style={{ left: (tick - start) * scale }}>{tick >= 1440 ? '翌' : ''}{String(Math.floor(tick / 60) % 24).padStart(2, '0')}:00</span>)}</div></div>
      </div></div>
    </div>
    <div className="timeline-scroll" tabIndex={0} role="region" aria-label="上映時刻（横スクロール可能）" onScroll={(event) => { if (axisRef.current) axisRef.current.scrollLeft = event.currentTarget.scrollLeft }}><div style={{ minWidth: `calc(var(--timeline-label-width, 160px) + ${(end - start) * scale}px)` }}>
      {screens.map((screen) => <div className="timeline-row" key={screen.id}>
        <div className="timeline-label"><strong>SCREEN {Number(screen.id.replace(/\D/g, ''))}</strong><small>{screen.type} · {screen.capacity}席</small></div>
        <div className="timeline-track" style={{ width: (end - start) * scale }}>
          {ticks.map((tick) => <span className="timeline-gridline" key={tick} style={{ left: (tick - start) * scale }} />)}
          {items.filter((item) => item.screenId === screen.id).map((item) => <a key={item.id} className={`timeline-show timeline-show--${item.status}`} href={`/admin/schedules/${item.id}/edit`} style={{ left: (minute(item.startAt) - start) * scale, width: Math.max(1, (minute(item.endAt) - minute(item.startAt)) * scale) }} title={`${item.movieTitle} ${jstParts(item.startAt).time}〜${jstParts(item.endAt).time}`}>
            <Poster url={item.moviePosterUrl} title={item.movieTitle} size="sm" />
            <div className="timeline-show__content"><strong>{item.movieTitle}</strong><span>{jstParts(item.startAt).time}〜{jstParts(item.endAt).date !== date ? '翌 ' : ''}{jstParts(item.endAt).time}</span><div className="schedule-show-badges"><ScheduleBadge status={item.displayStatus} /><ScheduleNotesBadge notes={item.notes} /></div></div>
          </a>)}
        </div>
      </div>)}
    </div></div>
    <p className="admin-field__hint">ブロックの幅は実際の上映時間に対応します。上映回を選択すると詳細・編集画面を開きます。</p>
  </section>
}
