import { useEffect, useId, useRef, useState } from 'react'
import { weekFromDate, rangeLabel, todayJST } from '../schedules'
import './ScheduleWeekPicker.css'

export function ScheduleWeekPicker({ startDate, onApply, onClose, selectionMode = 'week', dateLabel = '上映日' }: {
  startDate: string; onApply: (date: string) => void; onClose: () => void; selectionMode?: 'week' | 'day'; dateLabel?: string
}) {
  const [draft, setDraft] = useState(startDate)
  const [month, setMonth] = useState(() => startDate.slice(0, 7) + '-01')
  const dialogRef = useRef<HTMLDialogElement>(null)
  const backdropPressed = useRef(false)
  const uid = useId()
  const single = selectionMode === 'day'
  const end = single ? draft : weekFromDate(draft)[6].date
  const first = new Date(`${month}T00:00:00Z`)
  const gridStart = first.getTime() - first.getUTCDay() * 86_400_000
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0))
  // Include enough following days to show a full selected week at month end.
  const cells = single ? 42 : Math.ceil(((last.getTime() - gridStart) / 86_400_000 + 7) / 7) * 7
  const days = Array.from({ length: cells }, (_, i) => new Date(gridStart + i * 86_400_000).toISOString().slice(0, 10))
  const today = todayJST()

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null
    const dialog = dialogRef.current
    if (dialog && !dialog.open) dialog.showModal()
    dialog?.querySelector<HTMLButtonElement>('[aria-pressed="true"]')?.focus()
    return () => { dialog?.close(); previous?.focus() }
  }, [])

  const moveMonth = (offset: number) => setMonth(new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + offset, 1)).toISOString().slice(0, 10))
  return <dialog ref={dialogRef} className="admin-dialog schedule-calendar" aria-labelledby={`${uid}-title`} aria-describedby={`${uid}-hint`} onCancel={(e) => { e.preventDefault(); onClose() }}
    onPointerDown={(event) => {
      const rect = event.currentTarget.getBoundingClientRect()
      backdropPressed.current = event.target === event.currentTarget &&
        (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom)
    }}
    onClick={(event) => {
      if (backdropPressed.current && event.target === event.currentTarget) onClose()
      backdropPressed.current = false
    }}>
    <div className="schedule-calendar__body">
      <div className="schedule-calendar__title"><h2 id={`${uid}-title`}>{single ? `${dateLabel}を選択` : '表示する週を選択'}</h2><button type="button" className="schedule-calendar__nav" aria-label="閉じる" onClick={onClose}>×</button></div>
      <p id={`${uid}-hint`} className="admin-field__hint">{single ? `${dateLabel}を選択してください。` : '開始日を選ぶと、その日から7日間が選択されます。'}</p>
      <div className="schedule-calendar__month"><button type="button" className="schedule-calendar__nav" aria-label="前の月" onClick={() => moveMonth(-1)}>‹</button><strong aria-live="polite">{first.getUTCFullYear()}年{first.getUTCMonth() + 1}月</strong><button type="button" className="schedule-calendar__nav" aria-label="次の月" onClick={() => moveMonth(1)}>›</button></div>
      <div className="schedule-calendar__weekdays" aria-hidden="true">{[...'日月火水木金土'].map((day) => <span key={day}>{day}</span>)}</div>
      <div className={`schedule-calendar__days ${single ? 'schedule-calendar__days--single' : ''}`} role="group" aria-label={single ? dateLabel : '週の開始日'} onKeyDown={(e) => {
        const offset = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key]
        if (!offset) return
        const buttons = Array.from(e.currentTarget.querySelectorAll('button'))
        const index = buttons.indexOf(e.target as HTMLButtonElement)
        if (index >= 0 && buttons[index + offset]) { e.preventDefault(); buttons[index + offset].focus() }
      }}>
        {days.map((day) => <button type="button" key={day} className={`schedule-calendar__day ${day >= draft && day <= end ? 'is-in-range' : ''} ${day === draft ? 'is-start' : ''} ${day === end ? 'is-end' : ''} ${day.slice(0, 7) !== month.slice(0, 7) ? 'is-other-month' : ''}`} aria-label={`${day.replaceAll('-', '/')}${single ? '' : 'から7日間'}`} aria-pressed={day === draft} aria-current={day === today ? 'date' : undefined} onClick={() => { setDraft(day); if (day.slice(0, 7) !== month.slice(0, 7)) setMonth(day.slice(0, 7) + '-01') }}><span>{Number(day.slice(8))}</span></button>)}
      </div>
      <div className="schedule-calendar__selection" role="status"><span>{single ? `選択中の${dateLabel}` : '選択中の7日間'}</span><strong>{single ? draft.replaceAll('-', '/') : rangeLabel(draft)}</strong></div>
      <div className="schedule-calendar__footer"><button className="admin-btn admin-btn--secondary admin-btn--sm" type="button" onClick={() => { setDraft(today); setMonth(today.slice(0, 7) + '-01') }}>{single ? '今日' : '今日から'}</button><button className="admin-btn admin-btn--primary admin-btn--sm" type="button" onClick={() => onApply(draft)}>{single ? 'この日付に決定' : 'この7日間を表示'}</button></div>
    </div>
  </dialog>
}

export function ScheduleDatePicker(props: { date: string; onApply: (date: string) => void; onClose: () => void }) {
  return <ScheduleWeekPicker startDate={props.date} onApply={props.onApply} onClose={props.onClose} selectionMode="day" />
}
