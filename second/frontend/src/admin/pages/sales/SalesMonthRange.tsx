import { useId, useState } from 'react'
import { formatPeriod, todayJst } from '../../format'
import { monthRange, monthRangeError } from './dateRange'
import { SalesMonthPicker } from './SalesMonthPicker'

const FIELDS = [
  { key: 'from', label: '開始月' },
  { key: 'to', label: '終了月' },
] as const

// 月別表示の期間指定。日付は選ばせず、開始月・終了月をポップアップ（年の切り替え＋1〜12月）で選ぶ。
export function SalesMonthRange({ from, to, onApply }: {
  from: string; to: string; onApply: (range: { from: string; to: string }) => void
}) {
  const [draft, setDraft] = useState({ from: from.slice(0, 7), to: to.slice(0, 7) })
  const [picker, setPicker] = useState<'from' | 'to' | null>(null)
  const uid = useId()
  const today = todayJst()
  const error = monthRangeError(draft.from, draft.to)
  const changed = draft.from !== from.slice(0, 7) || draft.to !== to.slice(0, 7)
  const pickerField = FIELDS.find((field) => field.key === picker)

  return (
    <fieldset className="admin-date-range">
      <legend className="admin-visually-hidden">期間を月単位で指定</legend>
      {FIELDS.map((field) => (
        <div className="admin-date-range__field" key={field.key}>
          <span className="admin-date-range__label" id={`${uid}-${field.key}-label`}>
            {field.label}
          </span>
          <button
            type="button"
            className="admin-input admin-sales-month-trigger"
            aria-labelledby={`${uid}-${field.key}-label ${uid}-${field.key}-value`}
            aria-haspopup="dialog"
            aria-expanded={picker === field.key}
            aria-invalid={Boolean(error)}
            aria-describedby={error ? `${uid}-error` : undefined}
            onClick={() => setPicker(field.key)}
          >
            <span id={`${uid}-${field.key}-value`}>{formatPeriod(draft[field.key])}</span>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
              <rect x="3" y="5" width="18" height="16" rx="2" />
              <path d="M16 3v4M8 3v4M3 11h18M8 15h2M14 15h2" />
            </svg>
          </button>
        </div>
      ))}
      <button
        type="button"
        className="admin-btn admin-btn--secondary admin-btn--sm admin-date-range__apply"
        disabled={!changed || Boolean(error)}
        onClick={() => onApply(monthRange(draft.from, draft.to, today))}
      >
        適用
      </button>
      {error && (
        <p id={`${uid}-error`} className="admin-field__error admin-date-range__error" role="alert">
          {error}
        </p>
      )}
      {pickerField && (
        <SalesMonthPicker
          label={pickerField.label}
          value={draft[pickerField.key]}
          currentMonth={today.slice(0, 7)}
          rangeFrom={draft.from}
          rangeTo={draft.to}
          onClose={() => setPicker(null)}
          onSelect={(month) => {
            setDraft({ ...draft, [pickerField.key]: month })
            setPicker(null)
          }}
        />
      )}
    </fieldset>
  )
}
