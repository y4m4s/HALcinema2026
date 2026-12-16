import { useEffect, useRef, useState, type FormEvent } from 'react'
import { AdminLayout } from '../../components/AdminLayout'
import { ADMIN_SCREEN_NAMES } from '../../constants'
import { formatJstDateTime, todayJst } from '../../format'
import { admitTicket, verifyTicket, type TicketVerifyResult } from '../../api/tickets'
import { correctEntry, getAdmissions, type Entry, type Report, type Showing } from '../../api/admissions'
import { formatTicketDate } from '../../../ticket/ticketPdf'
import './tickets.css'

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : '処理に失敗しました。'
}

function showingLabel(show?: Showing) {
  return show ? `${formatJstDateTime(show.startAt).slice(-5)} ${show.screen} ${show.movie}` : '上映回情報なし'
}

export function AdmissionsPage() {
  const [date, setDate] = useState(() => todayJst())
  const [revision, setRevision] = useState(0)
  const [data, setData] = useState<{date: string; report: Report; time: string}>()
  const [error, setError] = useState('')
  const [selected, setSelected] = useState(0)
  const [query, setQuery] = useState('')
  const [editing, setEditing] = useState<Entry>()
  const [notice, setNotice] = useState('')
  const [scanKey, setScanKey] = useState(0)
  const refresh = () => setRevision(n => n + 1)

  useEffect(() => {
    const controller = new AbortController()
    let timer: number
    async function load() {
      try {
        const report = await getAdmissions(date, controller.signal)
        if (!controller.signal.aborted) {
          setData({ date, report, time: new Date().toLocaleTimeString('ja-JP') })
          setError('')
        }
      } catch (cause) {
        if (!controller.signal.aborted) setError(errorMessage(cause))
      } finally {
        if (!controller.signal.aborted) timer = window.setTimeout(load, 30000)
      }
    }
    void load()
    return () => { controller.abort(); window.clearTimeout(timer) }
  }, [date, revision])

  function changeDate(day: string) {
    if (!day) return
    setDate(day)
    setQuery('')
    setSelected(0)
    setNotice('')
    setError('')
    refresh()
  }

  // 続けて受付できるよう、同じ上映日なら選択中の上映回と検索語を残す。
  function handleAdmit(day: string) {
    if (day !== date) { changeDate(day); return }
    setNotice('')
    refresh()
  }

  const report = data?.date === date ? data.report : undefined
  const byId = new Map(report?.showings.map(item => [item.id, item]))
  const entries = report?.history.filter(item => (!selected || item.scheduleId === selected) &&
    [item.reservationNo, item.issueNo, item.seat].some(value => value.toUpperCase().includes(query.trim().toUpperCase()))) ?? []

  return <AdminLayout active="admissions" eyebrow="ADMIN / ADMISSIONS" title={ADMIN_SCREEN_NAMES.admissions}
    actions={<a className="admin-btn admin-btn--secondary" href="/admin/tickets">発券管理へ</a>}>
    <div className="admission-page">
      <TicketVerifyCard key={scanKey} onAdmit={handleAdmit} />
      <section className="admin-card admission-panel">
        <div className="admission-tools">
          <h2>上映回別の入場状況</h2>
          <label>上映日 <input className="admin-input" type="date" value={date} onChange={e => changeDate(e.target.value)} /></label>
          <button className="admin-link" onClick={() => changeDate(todayJst())}>今日</button>
          <button className="admin-btn admin-btn--secondary admin-btn--sm" onClick={refresh}>更新</button>
          {report && <small>{data?.time} 更新（30秒ごと）</small>}
        </div>
        <p className="ticket-admin__hint">確定済みの座席を集計しています。上映回を選ぶと履歴を絞り込めます。</p>
        {error && <p role="alert" className="admin-alert admin-alert--error">{error} 最新の状況を取得できませんでした。</p>}
        {!report && !error && <p role="status">読み込み中…</p>}
        {report && (report.showings.length ? <div className="admin-table-wrap admission-scroll">
          <table className="admin-table">
            <thead><tr><th>上映時刻・スクリーン・作品</th><th>予約</th><th>入場済み</th><th>未入場</th><th>入場率</th></tr></thead>
            <tbody>{report.showings.map(show => <tr key={show.id} className={selected === show.id ? 'is-selected' : ''}>
              <td><button className="admin-link" aria-pressed={selected === show.id} onClick={() => {
                setSelected(selected === show.id ? 0 : show.id); setQuery('')
              }}>{showingLabel(show)}</button></td>
              <td data-label="予約">{show.reserved}席</td><td data-label="入場済み">{show.admitted}席</td><td data-label="未入場">{show.reserved - show.admitted}席</td>
              <td data-label="入場率">{show.reserved ? <><progress aria-label="入場率" max={show.reserved} value={show.admitted} /> {Math.floor(show.admitted * 100 / show.reserved)}%</> : '—'}</td>
            </tr>)}</tbody>
          </table>
        </div> : <p>この日の公開上映回はありません。</p>)}
      </section>
      <section className="admin-card admission-panel">
        <div className="admission-tools">
          <h2>入場履歴 {report && `（${entries.length}件）`}</h2>
          <input type="search" aria-label="入場履歴の検索" placeholder="予約番号・発券番号・座席" className="admin-input" value={query} onChange={e => setQuery(e.target.value)} />
          {!!selected && <button className="admin-link" onClick={() => setSelected(0)}>{showingLabel(byId.get(selected))} × 解除</button>}
        </div>
        {notice && <p role="status" className="admin-alert admin-alert--success">{notice}</p>}
        {report && (entries.length ? <div className="admin-table-wrap admission-scroll">
          <table className="admin-table">
            <thead><tr><th>入場日時・担当者</th><th>上映回</th><th>座席</th><th>予約番号・発券番号</th><th>状態・訂正履歴</th></tr></thead>
            <tbody>{entries.map(entry => <tr key={entry.id}>
              <td data-label="入場日時・担当者">{formatJstDateTime(entry.admittedAt)}<br/>{entry.operator}</td>
              <td data-label="上映回">{showingLabel(byId.get(entry.scheduleId))}</td><td data-label="座席">{entry.seat}</td>
              <td data-label="予約番号・発券番号">{entry.reservationNo}<br/>{entry.issueNo}</td>
              <td data-label="状態・訂正履歴">{entry.correctedAt ? <>訂正済み ／ {formatJstDateTime(entry.correctedAt)} ／ {entry.correctedBy}<br/>{entry.reason}</> :
                <>入場済み <button className="admin-link" disabled={!!error} onClick={() => setEditing(entry)}>訂正する</button></>}</td>
            </tr>)}</tbody>
          </table>
        </div> : <p>該当する入場記録はありません。</p>)}
      </section>
    </div>
    {editing && <Correction entry={editing} showing={byId.get(editing.scheduleId)} close={() => setEditing(undefined)}
      saved={() => {
        setNotice(`${editing.reservationNo} ／ ${editing.seat} を未入場に戻しました。`)
        setEditing(undefined); setScanKey(n => n + 1); refresh()
      }} />}
  </AdminLayout>
}

function Correction({ entry, showing, close, saved }: { entry: Entry; showing?: Showing; close: () => void; saved: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => { dialog.current?.showModal() }, [])
  async function submit(e: FormEvent) {
    e.preventDefault()
    if (busy || !reason.trim()) return
    setBusy(true)
    try { await correctEntry(entry.id, reason.trim()); saved() }
    catch (cause) { setError(errorMessage(cause)); setBusy(false) }
  }
  return <dialog ref={dialog} className="admin-dialog" aria-labelledby="correct-title" onCancel={e => { e.preventDefault(); if (!busy) close() }}>
    <form className="admin-dialog__body" onSubmit={submit}>
      <h2 className="admin-dialog__title" id="correct-title">入場記録の訂正</h2>
      <p>{showingLabel(showing)}<br/>{entry.reservationNo} ／ {entry.seat} ／ {formatJstDateTime(entry.admittedAt)} 入場</p>
      <p className="admin-dialog__hint">この席を未入場に戻します。入場可能時間内なら、有効なQRコードで再び入場できます。訂正者・日時・理由が履歴に残ります。</p>
      <label className="admin-field">訂正理由（必須・200文字以内）
        <input required maxLength={200} className="admin-input" value={reason} onChange={e => setReason(e.target.value)} disabled={busy} />
      </label>
      {error && <p role="alert">{error}</p>}
      <div className="admin-dialog__footer">
        <button type="button" className="admin-btn admin-btn--secondary" disabled={busy} onClick={close}>キャンセル</button>
        <button className="admin-btn admin-btn--danger" disabled={!reason.trim() || busy}>未入場に戻す</button>
      </div>
    </form>
  </dialog>
}

function TicketVerifyCard({ onAdmit }: { onAdmit: (date: string) => void }) {
  const scanner = useRef<HTMLInputElement>(null)
  const [payload, setPayload] = useState('')
  const [done, setDone] = useState(false)
  const [result, setResult] = useState<TicketVerifyResult | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  // 前のQRの文字を選択しておき、次の読み取りで置き換わるようにする。
  const readyForNextScan = () => {
    scanner.current?.focus()
    scanner.current?.select()
  }

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault()
    if (!payload.trim() || busy) return
    setBusy(true)
    setDone(false)
    setResult(null)
    setError('')
    try {
      setResult(await verifyTicket(payload.trim()))
    } catch (cause) {
      setResult(null)
      setError(errorMessage(cause))
    } finally {
      setBusy(false)
      readyForNextScan()
    }
  }

  const confirmEntry = async () => {
    if (busy || done || !result?.valid) return
    setBusy(true)
    setError('')
    try {
      const entry = await admitTicket(payload.trim())
      setResult(entry)
      if (entry.valid) { setDone(true); setPayload(''); onAdmit(entry.ticket?.date || todayJst()) }
    } catch (cause) {
      setResult(null)
      setError(errorMessage(cause))
    } finally {
      setBusy(false)
      readyForNextScan()
    }
  }

  return (
    <section className="admin-card ticket-admin__verify" aria-labelledby="ticket-verify-title">
      <h2 id="ticket-verify-title" className="ticket-admin__heading">QRコード照合・入場確定</h2>
      <p className="ticket-admin__hint">入場は上映開始15分前から上映終了までです。照合後、座席と券種を確認して入場を確定してください。</p>
      <form className="ticket-admin__verify-form" onSubmit={onSubmit}>
        <input ref={scanner} aria-label="チケットのQRコード" autoComplete="off" className="admin-input admin-input--mono" value={payload} maxLength={120} placeholder="HALCINEMA-TICKET:T0000000001:..." readOnly={busy} onChange={(event) => { setPayload(event.target.value); setResult(null); setError('') }} />
        <button type="submit" className="admin-btn admin-btn--primary" disabled={busy || !payload.trim()}>照合する</button>
      </form>
      {error && <p className="admin-alert admin-alert--error">{error}</p>}
      {result && (
        <div className={`ticket-admin__verify-result ${result.valid ? 'is-valid' : 'is-invalid'}`} role="status">
          {result.valid && !done && <button type="button" className="admin-btn admin-btn--primary" disabled={busy}
            onClick={() => void confirmEntry()}>{result.seat} の入場を確定</button>}
          <strong>{result.valid ? '✓ ' : '✕ '}{result.message}</strong>
          {result.ticket && <span>{result.ticket.reservationNo} / {result.ticket.movieTitle} / {formatTicketDate(result.ticket.date)} {result.ticket.start} / {result.ticket.screen} / 座席 {result.seat || result.ticket.seats.join(' ')}</span>}
          {result.ticket && result.seat && <span>
            券種 {result.ticket.seatTypes[result.seat]} ／ {result.ticket.paymentStatus === 'paid' ? '支払済み' : '支払状況を確認してください'}
            {' ／ '}入場済み {Object.keys(result.ticket.admitted ?? {}).length} / {result.ticket.seats.length}席
          </span>}
        </div>
      )}
    </section>
  )
}
