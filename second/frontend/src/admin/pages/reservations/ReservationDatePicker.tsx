import { useEffect, useRef, useState } from 'react'

const weekdays = ['月', '火', '水', '木', '金', '土', '日']
const formatDate = (value: string) => new Intl.DateTimeFormat('ja-JP', {
  year: 'numeric', month: 'long', day: 'numeric', weekday: 'short',
}).format(new Date(`${value}T12:00:00`))

function shiftMonth(month: string, change: number) {
  const date = new Date(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 1 + change, 1)
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`
}

function calendarDays(month: string) {
  const year = Number(month.slice(0, 4))
  const monthIndex = Number(month.slice(5, 7)) - 1
  const leading = (new Date(year, monthIndex, 1).getDay() + 6) % 7
  const count = new Date(year, monthIndex + 1, 0).getDate()
  return [...Array<string>(leading).fill(''), ...Array.from({ length: count }, (_, index) =>
    `${month}-${String(index + 1).padStart(2, '0')}`)]
}

type Props = {
  value: string
  counts: Record<string, number>
  disabled: boolean
  onChange: (date: string) => void
}

export function ReservationDatePicker({ value, counts, disabled, onChange }: Props) {
  const [open, setOpen] = useState(false)
  const [month, setMonth] = useState(value.slice(0, 7))
  const containerRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const calendarRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const initialDay = calendarRef.current?.querySelector<HTMLButtonElement>('button[aria-pressed="true"]')
      || calendarRef.current?.querySelector<HTMLButtonElement>('.reservation-calendar-grid button:not(:disabled)')
    initialDay?.focus()
    const onPointerDown = (event: PointerEvent) => {
      if (event.target instanceof Node && !containerRef.current?.contains(event.target)) setOpen(false)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        setOpen(false)
        triggerRef.current?.focus()
      }
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  return <div className="reservation-date-picker" ref={containerRef}
    onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false) }}>
    <span className="reservation-field-label" id="reservation-date-label">上映日</span>
    <button ref={triggerRef} type="button" className="reservation-date-trigger" disabled={disabled}
      aria-labelledby="reservation-date-label reservation-date-value" aria-expanded={open} aria-controls="reservation-calendar"
      onClick={() => { setMonth(value.slice(0, 7)); setOpen(!open) }}>
      <span id="reservation-date-value">{value ? formatDate(value) : '上映日を選択'}</span><span aria-hidden="true">▾</span>
    </button>
    {open && <div className="reservation-calendar" id="reservation-calendar" ref={calendarRef} role="group" aria-label="上映日を選択">
      <div className="reservation-calendar-heading">
        <button type="button" aria-label="前月" onClick={() => setMonth(shiftMonth(month, -1))}>‹</button>
        <strong aria-live="polite">{Number(month.slice(0, 4))}年{Number(month.slice(5, 7))}月</strong>
        <button type="button" aria-label="翌月" onClick={() => setMonth(shiftMonth(month, 1))}>›</button>
      </div>
      <div className="reservation-calendar-grid">{weekdays.map((day) => <span className="reservation-weekday" key={day}>{day}</span>)}
        {calendarDays(month).map((day, index) => day ? <button type="button" key={day} disabled={!counts[day]}
          className={day === value ? 'is-current' : ''} aria-pressed={day === value}
          aria-label={`${formatDate(day)}${counts[day] ? `、${counts[day]}回上映` : '、上映なし'}`}
          onClick={() => { onChange(day); setOpen(false); triggerRef.current?.focus() }}>
          <span>{Number(day.slice(8, 10))}</span>{counts[day] ? <small>{counts[day]}回</small> : null}
        </button> : <span key={`blank-${index}`} />)}
      </div>
      <p className="reservation-calendar-note">上映のある日を選択できます。</p>
    </div>}
  </div>
}
