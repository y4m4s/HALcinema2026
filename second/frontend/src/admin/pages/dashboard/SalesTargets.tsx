import { useEffect, useRef, useState } from 'react'
import { getSalesTrends, updateSalesTargets } from '../../api/sales'
import { formatYen } from '../../format'
import type { SalesTrendPoint } from '../../salesTypes'
import { useSalesResource } from '../sales/useSalesQuery'

async function loadYear(year: number, signal: AbortSignal) {
  const query = { basis: 'purchase', movieId: '', scheduleId: '', interval: 'month' } as const
  const load = (y: number) => getSalesTrends({ ...query, from: y + '-01-01', to: y + '-12-31' }, signal)
  const [current, previous] = await Promise.all([load(year), load(year - 1)])
  return current.points.map((p, i) => ({ ...p, priorSales: previous.points[i].sales }))
}

export function SalesTargets({ date, close, saved }: { date: string; close: () => void; saved: () => void }) {
  const ref = useRef<HTMLDialogElement>(null)
  const [year, setYear] = useState(Number(date.slice(0, 4)))
  const { state, retry } = useSalesResource(loadYear, year)
  const [edits, setEdits] = useState<Record<string, string>>({})
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => { ref.current?.showModal() }, [])
  const rows = state.kind === 'ready' ? state.data : []
  const value = (p: SalesTrendPoint) => edits[p.period] ?? String(p.target ?? '')
  const changes = Object.fromEntries(rows.filter(p => value(p) !== String(p.target ?? ''))
    .map(p => [p.period, value(p) ? Number(value(p)) : null]))
  const dirty = Object.keys(changes).length > 0
  const annual = rows.reduce((total, p) => total + Number(value(p)), 0)

  async function save() {
    setSaving(true)
    try {
      await updateSalesTargets(changes)
      saved()
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存に失敗しました。')
      setSaving(false)
    }
  }

  return <dialog ref={ref} className="admin-dialog admin-dialog--wide" aria-labelledby="target-title"
    onCancel={e => { e.preventDefault(); if (!saving) close() }}>
    <form className="admin-dialog__body" onSubmit={e => { e.preventDefault(); if (dirty && !saving) void save() }}>
      <h2 id="target-title" className="admin-dialog__title">売上目標設定</h2>
      <p className="admin-dialog__hint">全館の購入日基準の目標額です。空欄で保存すると、その月の目標を解除します。</p>
      <div className="target-tools">
        <button type="button" className="admin-link" disabled={dirty || saving || year <= 1901} onClick={() => setYear(year - 1)}>‹ 前年</button>
        <strong>{year}年</strong>
        <button type="button" className="admin-link" disabled={dirty || saving || year >= 9999} onClick={() => setYear(year + 1)}>翌年 ›</button>
      </div>
      {state.kind === 'loading' && <p role="status">読み込み中…</p>}
      {state.kind === 'error' && <p role="alert">{state.message} <button type="button" className="admin-link" onClick={retry}>再読み込み</button></p>}
      {state.kind === 'ready' && <>
        <div className="target-row"><span>月</span><span>目標額（円）</span><span>前年同月実績</span></div>
        {rows.map(p => <label key={p.period} className="target-row">
          {Number(p.period.slice(5))}月
          <input className="admin-input" inputMode="numeric" pattern="[1-9][0-9]{0,11}" maxLength={12} placeholder="未設定"
            aria-label={p.period + ' 売上目標（円）'} disabled={saving} value={value(p)}
            onChange={e => setEdits({ ...edits, [p.period]: e.target.value.normalize('NFKC').replaceAll(',', '').trim() })} />
          <span>{formatYen(p.priorSales)}</span>
        </label>)}
        <div className="target-tools">
          <button type="button" className="admin-link" disabled={saving} onClick={() => setEdits({ ...edits,
            ...Object.fromEntries(rows.filter(p => !value(p)).map(p => [p.period, '10000000'])) })}>空欄に仮の1,000万円を入力</button>
          <strong>年間合計 {Number.isFinite(annual) ? formatYen(annual) : '—'}</strong>
        </div>
      </>}
      {error && <p role="alert">{error}</p>}
      <div className="admin-dialog__footer">
        <button type="button" className="admin-btn admin-btn--secondary" disabled={saving} onClick={close}>キャンセル</button>
        <button className="admin-btn admin-btn--primary" disabled={!dirty || saving}>{saving ? '保存中…' : '保存'}</button>
      </div>
    </form>
  </dialog>
}

export function TargetPace({ date, point }: { date: string; point: SalesTrendPoint }) {
  if (!point.target) return null
  const [year, month, day] = date.split('-').map(Number)
  const days = new Date(Date.UTC(year, month, 0)).getUTCDate()
  const left = days - day + 1
  const gap = point.target - point.sales
  return <section className="admin-card target-pace" aria-label="今月の目標進捗">
    <strong>今月の売上目標 {formatYen(point.target)}</strong>
    <progress value={Math.min(point.sales, point.target)} max={point.target} aria-label="売上達成率" />
    <span>月間経過率（昨日まで） {((day - 1) / days * 100).toFixed(1)}%</span>
    <span>{gap > 0 ? `残り${left}日（本日含む）の日商目安 ${formatYen(Math.ceil(gap / left))}` : '目標達成'}</span>
  </section>
}
