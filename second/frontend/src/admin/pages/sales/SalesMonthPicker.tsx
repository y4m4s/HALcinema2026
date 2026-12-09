import { useEffect, useId, useRef, useState } from 'react'
import { formatPeriod } from '../../format'
import '../../components/ScheduleWeekPicker.css'

const MONTHS = Array.from({ length: 12 }, (_, index) => index + 1)
const COLUMNS = 4

// 月を選ぶポップアップ。上で年を切り替え、下の1〜12月から選ぶ。未来の月は選べない。
// rangeFrom・rangeTo を渡すと、その間の月を帯で示す（開始月・終了月の関係が分かるように）。
export function SalesMonthPicker({ label, value, currentMonth, rangeFrom, rangeTo, onSelect, onClose }: {
  label: string
  value: string
  currentMonth: string
  rangeFrom: string
  rangeTo: string
  onSelect: (month: string) => void
  onClose: () => void
}) {
  const [year, setYear] = useState(() => Number(value.slice(0, 4)))
  const dialogRef = useRef<HTMLDialogElement>(null)
  const backdropPressed = useRef(false)
  const uid = useId()
  const currentYear = Number(currentMonth.slice(0, 4))

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null
    const dialog = dialogRef.current
    if (dialog && !dialog.open) dialog.showModal()
    dialog?.querySelector<HTMLButtonElement>('[aria-pressed="true"]')?.focus()
    return () => {
      dialog?.close()
      previous?.focus()
    }
  }, [])

  return (
    <dialog
      ref={dialogRef}
      className="admin-dialog schedule-calendar admin-month-picker"
      aria-labelledby={`${uid}-title`}
      onCancel={(event) => {
        event.preventDefault()
        onClose()
      }}
      onPointerDown={(event) => {
        const rect = event.currentTarget.getBoundingClientRect()
        backdropPressed.current =
          event.target === event.currentTarget &&
          (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom)
      }}
      onClick={(event) => {
        if (backdropPressed.current && event.target === event.currentTarget) onClose()
        backdropPressed.current = false
      }}
    >
      <div className="schedule-calendar__body">
        <div className="schedule-calendar__title">
          <h2 id={`${uid}-title`}>{label}を選択</h2>
          <button type="button" className="schedule-calendar__nav" aria-label="閉じる" onClick={onClose}>
            ×
          </button>
        </div>

        <div className="schedule-calendar__month">
          <button type="button" className="schedule-calendar__nav" aria-label="前の年" onClick={() => setYear(year - 1)}>
            ‹
          </button>
          <strong aria-live="polite">{year}年</strong>
          <button
            type="button"
            className="schedule-calendar__nav"
            aria-label="次の年"
            disabled={year >= currentYear}
            onClick={() => setYear(year + 1)}
          >
            ›
          </button>
        </div>

        <div
          className="admin-month-picker__grid"
          role="group"
          aria-label={`${year}年の月`}
          onKeyDown={(event) => {
            const offset = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -COLUMNS, ArrowDown: COLUMNS }[event.key]
            if (!offset) return
            const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'))
            const next = buttons[buttons.indexOf(event.target as HTMLButtonElement) + offset]
            if (next) {
              event.preventDefault()
              next.focus()
            }
          }}
        >
          {MONTHS.map((number) => {
            const month = `${year}-${String(number).padStart(2, '0')}`
            const inRange = rangeFrom <= rangeTo && month >= rangeFrom && month <= rangeTo
            return (
              <button
                key={month}
                type="button"
                className={`admin-month-picker__month ${inRange ? 'is-in-range' : ''}`}
                aria-label={formatPeriod(month)}
                aria-pressed={month === value}
                aria-current={month === currentMonth ? 'date' : undefined}
                disabled={month > currentMonth}
                onClick={() => onSelect(month)}
              >
                {number}月
              </button>
            )
          })}
        </div>

        <div className="schedule-calendar__footer">
          <button
            type="button"
            className="admin-btn admin-btn--secondary admin-btn--sm"
            onClick={() => onSelect(currentMonth)}
          >
            今月
          </button>
          <span className="admin-month-picker__hint">月を押すと決定します</span>
        </div>
      </div>
    </dialog>
  )
}
