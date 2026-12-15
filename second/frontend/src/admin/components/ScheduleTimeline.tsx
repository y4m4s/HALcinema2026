import { useRef } from 'react'
import { jstParts, type Schedule, type Screen } from '../schedules'
import { ScheduleBadge } from './ScheduleBadge'
import { ScheduleNotesBadge } from './ScheduleNotesBadge'
import { Poster } from './Poster'

export function ScheduleTimeline({ date, items, screens }: { date: string; items: Schedule[]; screens: Screen[] }) {
  const axisRef = useRef<HTMLDivElement>(null)
  const drag = useRef<{ id: number; x: number; left: number } | null>(null)
  const dragged = useRef(false)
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
      <div className="timeline-heading"><h2>上映スケジュール</h2><span role="status">{date.replaceAll('-', '/')} · 全{items.length}件</span></div>
      <div className="timeline-axis-viewport" ref={axisRef}><div style={{ minWidth: `calc(var(--timeline-label-width, 160px) + ${(end - start) * scale}px)` }}>
      <div className="timeline-row timeline-axis"><div className="timeline-label">スクリーン</div><div className="timeline-track" style={{ width: (end - start) * scale }}>{ticks.map((tick) => <span className="timeline-tick" key={tick} style={{ left: (tick - start) * scale }}>{tick >= 1440 ? '翌' : ''}{String(Math.floor(tick / 60) % 24).padStart(2, '0')}:00</span>)}</div></div>
      </div></div>
    </div>
    <div className="timeline-scroll" tabIndex={0} role="region" aria-label="上映時刻（左右にドラッグしてスクロール）"
      onDragStart={(event) => event.preventDefault()}
      onPointerDown={(event) => {
        if (!event.isPrimary || event.button !== 0) return
        dragged.current = false
        // Touch devices already support native scrolling.
        if (event.pointerType === 'touch') return
        const viewport = event.currentTarget
        if (event.clientY >= viewport.getBoundingClientRect().top + viewport.clientHeight) return
        drag.current = { id: event.pointerId, x: event.clientX, left: viewport.scrollLeft }
        // Keep normal clicks targeted at the original link.
        ;(event.target as Element).setPointerCapture(event.pointerId)
      }}
      onPointerMove={(event) => {
        const start = drag.current
        if (!start || start.id !== event.pointerId) return
        const offset = event.clientX - start.x
        if (!dragged.current && Math.abs(offset) < 5) return
        dragged.current = true
        event.currentTarget.scrollLeft = start.left - offset
      }}
      onLostPointerCapture={(event) => {
        if (drag.current?.id === event.pointerId) drag.current = null
      }}
      onClickCapture={(event) => {
        if (dragged.current && event.detail > 0) {
          event.preventDefault()
          event.stopPropagation()
        }
      }}
      onScroll={(event) => { if (axisRef.current) axisRef.current.scrollLeft = event.currentTarget.scrollLeft }}><div style={{ minWidth: `calc(var(--timeline-label-width, 160px) + ${(end - start) * scale}px)` }}>
      {screens.map((screen) => <div className="timeline-row" key={screen.id}>
        <div className="timeline-label"><strong>SCREEN {Number(screen.id.replace(/\D/g, ''))}</strong><small>{screen.type} · {screen.capacity}席</small></div>
        <div className="timeline-track" style={{ width: (end - start) * scale }}>
          {ticks.map((tick) => <span className="timeline-gridline" key={tick} style={{ left: (tick - start) * scale }} />)}
          {items.filter((item) => item.screenId === screen.id).map((item) => <a key={item.id} className={`timeline-show timeline-show--${item.status}`} href={`/admin/schedules/${item.id}/edit`} style={{ left: (minute(item.startAt) - start) * scale, width: Math.max(1, (minute(item.endAt) - minute(item.startAt)) * scale) }} title={`${item.movieTitle} ${jstParts(item.startAt).time}〜${jstParts(item.endAt).time}`}>
            <Poster url={item.moviePosterUrl} title={item.movieTitle} size="sm" />
            <div className="timeline-show__content"><strong>{item.movieTitle}</strong><span>{jstParts(item.startAt).time}〜{jstParts(item.endAt).date !== date ? '翌 ' : ''}{jstParts(item.endAt).time}</span></div>
            <div className="schedule-show-badges"><ScheduleBadge status={item.displayStatus} /><ScheduleNotesBadge notes={item.notes} compact /></div>
          </a>)}
        </div>
      </div>)}
    </div></div>
  </section>
}
