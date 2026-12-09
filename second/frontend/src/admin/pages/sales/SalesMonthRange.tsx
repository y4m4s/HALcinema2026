import { useId, useState } from 'react'
import { formatPeriod, todayJst } from '../../format'
import { addMonths, monthRange, monthRangeError } from './dateRange'

// 選べる月の数（今月から遡って3年分）
const SELECTABLE_MONTHS = 36

// 月別表示の期間指定。日付は選ばせず、開始月・終了月だけを選ぶ。
export function SalesMonthRange({ from, to, onApply }: {
  from: string; to: string; onApply: (range: { from: string; to: string }) => void
}) {
  const [draft, setDraft] = useState({ from: from.slice(0, 7), to: to.slice(0, 7) })
  const uid = useId()
  const today = todayJst()
  const current = today.slice(0, 7)
  // 新しい月が上に来るよう、今月から過去へ並べる。URLで指定された古い月も選択肢に残す。
  const oldest = [addMonths(current, -(SELECTABLE_MONTHS - 1)), draft.from, draft.to].sort()[0]
  const months: string[] = []
  for (let month = current; month >= oldest; month = addMonths(month, -1)) months.push(month)

  const error = monthRangeError(draft.from, draft.to)
  const changed = draft.from !== from.slice(0, 7) || draft.to !== to.slice(0, 7)

  return (
    <fieldset className="admin-date-range">
      <legend className="admin-visually-hidden">期間を月単位で指定</legend>
      {(['from', 'to'] as const).map((field) => (
        <div className="admin-date-range__field" key={field}>
          <label className="admin-date-range__label" htmlFor={`${uid}-${field}`}>
            {field === 'from' ? '開始月' : '終了月'}
          </label>
          <div className="admin-select">
            <select
              id={`${uid}-${field}`}
              value={draft[field]}
              aria-invalid={Boolean(error)}
              aria-describedby={error ? `${uid}-error` : undefined}
              onChange={(event) => setDraft({ ...draft, [field]: event.target.value })}
            >
              {months.map((month) => (
                <option key={month} value={month}>
                  {formatPeriod(month)}
                </option>
              ))}
            </select>
          </div>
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
    </fieldset>
  )
}
