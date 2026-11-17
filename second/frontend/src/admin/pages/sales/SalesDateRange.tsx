import { useId, useState } from 'react'
import { ScheduleWeekPicker } from '../../components/ScheduleWeekPicker'
import { todayJst } from '../../format'
import { dateRangeError, parseDateInput } from './dateRange'

export function SalesDateRange({ from, to, onApply }: {
  from: string; to: string; onApply: (range: { from: string; to: string }) => void
}) {
  const [draft, setDraft] = useState({ from: from.replaceAll('-', '/'), to: to.replaceAll('-', '/') })
  const [calendar, setCalendar] = useState<'from' | 'to' | null>(null)
  const [touched, setTouched] = useState(false)
  const uid = useId()
  const error = dateRangeError(draft.from, draft.to)
  const changed = parseDateInput(draft.from) !== from || parseDateInput(draft.to) !== to
  const apply = () => {
    setTouched(true)
    const start = parseDateInput(draft.from), end = parseDateInput(draft.to)
    if (!error && start && end) onApply({ from: start, to: end })
  }

  return (
    <fieldset className="admin-date-range" onKeyDown={(event) => {
      if (event.key === 'Enter' && event.target instanceof HTMLInputElement) { event.preventDefault(); apply() }
    }}>
      <legend className="admin-visually-hidden">期間を指定</legend>
      {(['from', 'to'] as const).map((field) => {
        const label = field === 'from' ? '開始日' : '終了日'
        return <div className="admin-date-range__field" key={field}>
          <label className="admin-date-range__label" htmlFor={`${uid}-${field}`}>{label}</label>
          <div className="admin-date-range__control">
            <input id={`${uid}-${field}`} type="text" inputMode="numeric" autoComplete="off"
              className="admin-input admin-date-range__input" value={draft[field]} placeholder="YYYY/MM/DD"
              aria-invalid={touched && Boolean(error)} aria-describedby={touched && error ? `${uid}-error` : `${uid}-hint`}
              onChange={(event) => setDraft({ ...draft, [field]: event.target.value })}
              onBlur={() => {
                setTouched(true)
                const parsed = parseDateInput(draft[field])
                if (parsed) setDraft((current) => ({ ...current, [field]: parsed.replaceAll('-', '/') }))
              }} />
            <button type="button" className="admin-date-range__calendar" aria-label={`${label}をカレンダーで選択`}
              aria-haspopup="dialog" aria-expanded={calendar === field} onClick={() => setCalendar(field)}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
                <rect x="3" y="5" width="18" height="16" rx="2" /><path d="M16 3v4M8 3v4M3 11h18M8 15h2M14 15h2" />
              </svg>
            </button>
          </div>
        </div>
      })}
      <div className="admin-date-range__actions">
        <span id={`${uid}-hint`} className="admin-sales-field__hint">数字8桁でも入力できます</span>
        <button type="button" className="admin-btn admin-btn--secondary admin-btn--sm" disabled={!changed} onClick={apply}>適用</button>
      </div>
      {touched && error && <p id={`${uid}-error`} className="admin-field__error admin-date-range__error" role="alert">{error}</p>}
      {calendar && <ScheduleWeekPicker startDate={parseDateInput(draft[calendar]) ?? todayJst()} selectionMode="day"
        dateLabel={calendar === 'from' ? '開始日' : '終了日'} onClose={() => setCalendar(null)}
        onApply={(date) => { setDraft({ ...draft, [calendar]: date.replaceAll('-', '/') }); setTouched(true); setCalendar(null) }} />}
    </fieldset>
  )
}
