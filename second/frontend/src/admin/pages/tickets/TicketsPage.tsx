import { useEffect, useState, type FormEvent } from 'react'
import { AdminLayout } from '../../components/AdminLayout'
import { ADMIN_SCREEN_NAMES } from '../../constants'
import { formatJstDateTime, formatJstShowtime } from '../../format'
import {
  admitTicket, getTicket, issueTicket, listTickets, verifyTicket, voidTicket,
  type AdminTicketListItem, type TicketStatusFilter, type TicketVerifyResult,
} from '../../api/tickets'
import {
  checkTicketVersion, downloadTicketPdf, formatTicketDate, ticketLinesLabel, ticketQRDataURL, type TicketData,
} from '../../../ticket/ticketPdf'
import './tickets.css'

// チケット発券管理（四次開発）。予約を検索して窓口発券・再発券・取消・PDF出力・QR照合を行う。

const FILTERS: { value: TicketStatusFilter; label: string }[] = [
  { value: '', label: 'すべて' },
  { value: 'none', label: '未発券' },
  { value: 'issued', label: '発券済み' },
  { value: 'reissued', label: '再発券済み' },
]

const TICKET_STATUS_LABELS: Record<AdminTicketListItem['ticketStatus'], string> = {
  none: '未発券',
  issued: '発券済み',
  reissued: '再発券済み',
}

const CHANNEL_LABELS: Record<string, string> = { member: '会員サイト', guest: '予約照会', admin: '窓口' }

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : '処理に失敗しました。'
}

export function TicketsPage() {
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<TicketStatusFilter>('')
  const [page, setPage] = useState(1)
  const [pages, setPages] = useState(1)
  const [total, setTotal] = useState(0)
  const [date, setDate] = useState('')
  const [items, setItems] = useState<AdminTicketListItem[]>([])
  const [loading, setLoading] = useState(true)
  const [listError, setListError] = useState('')
  const [selectedNo, setSelectedNo] = useState('')
  const [ticket, setTicket] = useState<TicketData | null>(null)
  const [detailError, setDetailError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const [targets, setTargets] = useState<string[]>([])
  const [reason, setReason] = useState('')
  const [qrImage, setQrImage] = useState({ payload: '', url: '' })

  // 発券などの操作後に一覧・詳細を取り直すためのカウンタ。
  const [listReload, setListReload] = useState(0)
  const [detailReload, setDetailReload] = useState(0)

  // 一覧の取得は常に「今の検索条件」で行い、古い条件の応答は捨てる。
  useEffect(() => {
    let cancelled = false
    const timer = window.setTimeout(async () => {
      setLoading(true)
      setListError('')
      try {
        const result = await listTickets({ q: query.trim(), ticketStatus: filter, date, page })
        if (!cancelled) {
          setItems(result.items)
          setPages(result.pages)
          setPage(result.page)
          setTotal(result.total)
        }
      } catch (error) {
        if (!cancelled) setListError(errorMessage(error))
      } finally {
        if (!cancelled) setLoading(false)
      }
    }, 250)
    return () => { cancelled = true; window.clearTimeout(timer) }
  }, [query, filter, date, page, listReload])

  useEffect(() => {
    if (!selectedNo) return
    let cancelled = false
    getTicket(selectedNo)
      .then((data) => { if (!cancelled) setTicket(data) })
      .catch((error) => { if (!cancelled) { setTicket(null); setDetailError(errorMessage(error)) } })
    return () => { cancelled = true }
  }, [selectedNo, detailReload])

  const [seat, setSeat] = useState('')
  const selectedSeat = ticket?.seats.includes(seat) ? seat : ticket?.seats[0] ?? ''
  const payload = ticket?.seatQR?.[selectedSeat]
  useEffect(() => {
    if (!payload) return
    let cancelled = false
    void ticketQRDataURL(payload, 360).then((url) => { if (!cancelled) setQrImage({ payload, url }) })
    return () => { cancelled = true }
  }, [payload])

  // 取消後も含め、発券履歴があれば再発券（理由必須）として扱う。サーバーと同じ条件。
  const hasHistory = Boolean(ticket?.history && ticket.history.length > 0)

  // 表示中の発券と一致するQR画像だけを使う（再発券・取消の直後に古いQRを出さない）。
  const qr = payload && qrImage.payload === payload ? qrImage.url : ''

  const select = (no: string) => {
    if (busy) return
    if (no === selectedNo) {
      // 同じ予約の再選択では詳細を消さない。取得に失敗していた場合だけ取り直す。
      if (detailError && !ticket) { setDetailError(''); setDetailReload((n) => n + 1) }
      return
    }
    setSeat('')
    setTargets([])
    setSelectedNo(no)
    setTicket(null)
    setDetailError('')
    setNotice('')
    setReason('')
  }

  // 処理中は一覧の選択を止めているので、応答は処理を始めた予約のものとして反映できる。
  const runAction = async (action: () => Promise<TicketData>, message: string, printAfter = false) => {
    setBusy(true)
    setDetailError('')
    setNotice('')
    let updated: TicketData
    try {
      updated = await action()
    } catch (error) {
      setDetailError(errorMessage(error))
      setDetailReload(n => n + 1)
      setTargets([])
      setBusy(false)
      return
    }
    // 発券はこの時点でサーバーに確定している。PDFの失敗とは分けて伝える。
    setTargets([])
    setTicket(updated)
    setReason('')
    setNotice(message)
    setListReload((n) => n + 1)
    if (printAfter && updated.issue) {
      try {
        await downloadTicketPdf(targets.length ? { ...updated, seats: targets } : updated)
        setNotice(`${message}PDFを出力しました。`)
      } catch (error) {
        setDetailError(`発券は完了しています。PDFの出力に失敗したので「PDFを再出力」を押してください。（${errorMessage(error)}）`)
      }
    }
    setBusy(false)
  }

  const issuedSeats = (number: string) => ticket?.seats.filter(code =>
    ticket.seatIssues?.[code] === number && ticket.seatQR?.[code]
  ).join('・')

  const onIssue = (event: FormEvent) => {
    event.preventDefault()
    if (!ticket) return
    const reissue = hasHistory
    if (reissue && !reason.trim()) { setDetailError('再発券の理由を入力してください。'); return }
    if (ticket.issue && !targets.length) { setDetailError('再発券する座席を選択してください。'); return }
    const expected = ticket.history?.[0]?.issueNo ?? ''
    const seats = ticket.issue ? targets : []
    void runAction(() => issueTicket(ticket.reservationNo, reason.trim(), expected, seats),
      seats.length ? `${seats.join('・')} を再発券しました。対象席の旧QRは無効です。` : '発券しました。', true)
  }

  const onPrint = async () => {
    if (!ticket?.issue) return
    setBusy(true)
    setDetailError('')
    try {
      const latest = await getTicket(ticket.reservationNo)
      setTicket(latest)
      setTargets([])
      checkTicketVersion(ticket, latest)
      await downloadTicketPdf(latest)
      setNotice('PDFを出力しました。')
    } catch (error) {
      setDetailError(errorMessage(error))
    } finally {
      setBusy(false)
    }
  }

  const onVoid = () => {
    if (!ticket?.issue) return
    if (!window.confirm(`${ticket.reservationNo} の発券を取り消します。QRコードは使えなくなります。よろしいですか？`)) return
    const issueNo = ticket.issue.issueNo
    const note = window.prompt('取消理由を入力してください（必須・100文字以内）')
    if (note === null) return
    if (!note.trim() || [...note.trim()].length > 100) { setDetailError('取消理由を1〜100文字で入力してください。'); return }
    void runAction(() => voidTicket(ticket.reservationNo, issueNo, note.trim()), '発券を取り消しました。')
  }

  return (
    <AdminLayout active="tickets" eyebrow="ADMIN / TICKETS" title={ADMIN_SCREEN_NAMES.tickets}>
      <div className="ticket-admin">
        <section className="admin-card ticket-admin__list" aria-labelledby="ticket-list-title">
          <h2 id="ticket-list-title" className="ticket-admin__heading">予約検索</h2>
          <div className="admin-toolbar">
            <label className="admin-search">
              <span className="admin-search__icon" aria-hidden="true" />
              <span className="admin-visually-hidden">予約を検索</span>
              <input
                type="search"
                value={query}
                maxLength={100}
                placeholder="予約番号・氏名・メール・電話番号"
                onChange={(event) => { setQuery(event.target.value); setPage(1) }}
              />
            </label>
            <div className="admin-filter" role="group" aria-label="発券状態で絞り込み">
              {FILTERS.map((item) => (
                <button key={item.value || 'all'} type="button" className="admin-filter__item" aria-pressed={filter === item.value} onClick={() => { setFilter(item.value); setPage(1) }}>
                  {item.label}
                </button>
              ))}
            </div>
          </div>
          <div className="ticket-admin__pagination">
            <label>上映日 <input type="date" className="admin-input" value={date}
              onChange={e => { setDate(e.target.value); setPage(1) }} /></label>
            {date && <button className="admin-link" onClick={() => { setDate(''); setPage(1) }}>日付を解除</button>}
            <span aria-live="polite">{loading ? '検索中…' : `全${total}件 ${page} / ${pages}ページ`}</span>
            <button className="admin-link" disabled={loading || page <= 1} onClick={() => setPage(page - 1)}>前へ</button>
            <button className="admin-link" disabled={loading || page >= pages} onClick={() => setPage(page + 1)}>次へ</button>
          </div>
          {listError && <p className="admin-alert admin-alert--error">{listError}</p>}
          <div key={page} className="admin-table-wrap ticket-admin__table">
            <table className="admin-table">
              <thead>
                <tr>
                  <th>予約番号</th>
                  <th>お客様</th>
                  <th>作品 / 上映</th>
                  <th>発券状態</th>
                </tr>
              </thead>
              <tbody>
                {loading && items.length === 0 && <tr><td colSpan={4}>読み込み中…</td></tr>}
                {!loading && items.length === 0 && <tr><td colSpan={4}>該当する予約はありません。</td></tr>}
                {items.map((item) => (
                  <tr key={item.reservationNo} className={item.reservationNo === selectedNo ? 'is-selected' : ''}>
                    <td>
                      <button type="button" className="ticket-admin__no" disabled={busy} onClick={() => select(item.reservationNo)}>{item.reservationNo}</button>
                    </td>
                    <td>{item.customerName}</td>
                    <td>
                      <span className="ticket-admin__movie">{item.movieTitle}</span>
                      <span className="ticket-admin__sub">{formatJstShowtime(item.startAt)} / {item.screen}</span>
                    </td>
                    <td>
                      <span className={`ticket-admin__badge ticket-admin__badge--${item.ticketStatus}`}>{TICKET_STATUS_LABELS[item.ticketStatus]}</span>
                      {item.status === 'used' && <span className="ticket-admin__sub">入場済み</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section className="admin-card ticket-admin__detail" aria-labelledby="ticket-detail-title">
          <h2 id="ticket-detail-title" className="ticket-admin__heading">発券詳細</h2>
          {notice && <p className="admin-alert admin-alert--success" role="status">{notice}</p>}
          {detailError && <p className="admin-alert admin-alert--error" role="alert">{detailError}</p>}
          {!selectedNo && <p className="ticket-admin__empty">左の一覧から予約番号を選んでください。</p>}
          {selectedNo && !ticket && !detailError && <p className="ticket-admin__empty">読み込み中…</p>}
          {ticket && (
            <>
              <div className="ticket-admin__summary">
                <div className="ticket-admin__qr">
                  {qr ? <img src={qr} alt={`${ticket.reservationNo} の入場用QRコード`} /> : <span>{ticket.admitted?.[selectedSeat] ? '入場済み' : ticket.issue ? 'QR表示不可' : '未発券'}</span>}
                </div>
                <dl className="ticket-admin__info">
                  <div><dt>予約番号</dt><dd className="mono">{ticket.reservationNo}</dd></div>
                  <div><dt>作品</dt><dd>{ticket.movieTitle}</dd></div>
                  <div><dt>上映日時</dt><dd>{formatTicketDate(ticket.date)} {ticket.start}–{ticket.end}</dd></div>
                  <div><dt>スクリーン</dt><dd>{ticket.screen}</dd></div>
                  <div><dt>座席</dt><dd className="mono">{ticket.issue ? <select aria-label="QRコードを表示する座席" className="admin-input" value={selectedSeat} onChange={e => setSeat(e.target.value)}>
                    {ticket.seats.map(code => <option key={code} value={code}>{code}{ticket.admitted?.[code] || ticket.status === 'used' ? '（入場済み）' : ''}</option>)}
                  </select> : ticket.seats.join(' / ')}</dd></div>
                  <div><dt>券種</dt><dd>{ticketLinesLabel(ticket.tickets)}</dd></div>
                  <div><dt>お客様</dt><dd>{ticket.customerName} 様</dd></div>
                  <div><dt>選択席の発券</dt><dd className="mono">{ticket.issue ? `${ticket.seatIssues[selectedSeat]}（${formatJstDateTime(ticket.seatIssuedAt[selectedSeat])}）` : 'なし'}</dd></div>
                </dl>
              </div>

              {ticket.issuable ? (
                <form className="ticket-admin__actions" onSubmit={onIssue}>
                  {ticket.issue && <fieldset className="ticket-seat-targets" disabled={busy}>
                    <legend>再発券する座席を選択</legend>
                    {ticket.seats.map(code => <label key={code}>
                      <input type="checkbox" disabled={Boolean(ticket.admitted?.[code])}
                        checked={!ticket.admitted?.[code] && targets.includes(code)}
                        onChange={e => setTargets(e.target.checked ? [...targets, code] : targets.filter(s => s !== code))} />
                      {code} ／ {ticket.seatTypes[code]} {ticket.admitted?.[code] ? '（入場済み）' : ''}
                    </label>)}
                    <small>選択した座席だけ旧QRが無効になります。発券取消は予約全体が対象です。</small>
                  </fieldset>}
                  {hasHistory && (
                    <label className="admin-field">
                      <span className="admin-field__label">再発券の理由（必須）</span>
                      <input className="admin-input" value={reason} maxLength={100} placeholder="例：お客様がチケットを紛失したため" onChange={(event) => setReason(event.target.value)} />
                    </label>
                  )}
                  <div className="ticket-admin__buttons">
                    <button type="submit" className="admin-btn admin-btn--primary" disabled={busy}>{hasHistory ? '再発券してPDF出力' : '発券してPDF出力'}</button>
                    {ticket.issue && <button type="button" className="admin-btn admin-btn--secondary" disabled={busy} onClick={() => void onPrint()}>PDFを再出力</button>}
                    {ticket.issue && <button type="button" className="admin-btn admin-btn--danger" disabled={busy} onClick={onVoid}>発券を取消</button>}
                  </div>
                </form>
              ) : (
                <p className="ticket-admin__empty">{ticket.status === 'used' ? '入場済みのため発券できません。' : 'この予約は発券できない状態です。'}</p>
              )}

              <h3 className="ticket-admin__subheading">発券履歴</h3>
              {ticket.history && ticket.history.length > 0 ? (
                <table className="admin-table ticket-admin__history">
                  <thead><tr><th>発券番号</th><th>区分</th><th>経路</th><th>発券日時</th><th>状態</th><th>理由</th></tr></thead>
                  <tbody>
                    {ticket.history.map((issue) => (
                      <tr key={issue.issueNo}>
                        <td className="mono">{issue.issueNo}</td>
                        <td>{issue.issueType === 'reissue' ? '再発券' : '発券'}</td>
                        <td>{CHANNEL_LABELS[issue.channel] ?? issue.channel}{issue.issuedBy ? `（${issue.issuedBy}）` : ''}</td>
                        <td>{formatJstDateTime(issue.issuedAt)}</td>
                        <td>{issuedSeats(issue.issueNo) ? `有効（${issuedSeats(issue.issueNo)}）` : '有効席なし'}</td>
                        <td>{issue.reason || '―'}{issue.voidedAt && <div>{issue.voidedBy ? '取消' : '更新'} {formatJstDateTime(issue.voidedAt)} {issue.voidedBy} {issue.voidReason}</div>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : <p className="ticket-admin__empty">発券履歴はありません。</p>}
            </>
          )}
        </section>

        <TicketVerifyCard onAdmit={() => { setListReload(n => n + 1); setDetailReload(n => n + 1); setTargets([]) }} />
      </div>
    </AdminLayout>
  )
}

function TicketVerifyCard({ onAdmit }: { onAdmit: () => void }) {
  const [payload, setPayload] = useState('')
  const [done, setDone] = useState(false)
  const [result, setResult] = useState<TicketVerifyResult | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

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
    }
  }

  const confirmEntry = async () => {
    if (busy || done || !result?.valid) return
    setBusy(true)
    setError('')
    try {
      const entry = await admitTicket(payload.trim())
      setResult(entry)
      if (entry.valid) { setDone(true); setPayload(''); onAdmit() }
    } catch (cause) {
      setResult(null)
      setError(errorMessage(cause))
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="admin-card ticket-admin__verify"  aria-labelledby="ticket-verify-title">
      <h2 id="ticket-verify-title" className="ticket-admin__heading">QRコード照合</h2>
      <p className="ticket-admin__hint">入場は上映開始15分前から上映終了までです。照合後、座席と券種を確認して入場を確定してください。</p>
      <form className="ticket-admin__verify-form" onSubmit={onSubmit}>
        <input className="admin-input admin-input--mono" value={payload} maxLength={120} placeholder="HALCINEMA-TICKET:T0000000001:..." readOnly={busy} onChange={(event) => { setPayload(event.target.value); setResult(null); setError('') }} />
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
