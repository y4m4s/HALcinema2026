import { useEffect, useRef, useState, type FormEvent } from 'react'
import { AdminLayout } from '../../components/AdminLayout'
import { ReservationDatePicker } from './ReservationDatePicker'
import { ReservationSeatMap } from './ReservationSeatMap'
import {
  cancelReservation, createReservation, getReservation, getReservationMeta, getScheduleSeats, updateReservation,
} from '../../api/reservations'
import { ADMIN_SCREEN_NAMES } from '../../constants'
import type { AdminReservation, AdminSeat, ReservationMeta, ReservationStatus } from '../../reservationTypes'
import './reservations.css'

const labels: Record<ReservationStatus, string> = {
  pending: '仮予約', confirmed: '確定', cancelled: '取消', used: '入場済み', expired: '期限切れ',
}
const statusDescriptions: Record<ReservationStatus, string> = {
  pending: 'お支払い待ちで、座席を一時確保しています。',
  confirmed: '支払い確認済みで、座席が確保されています。',
  used: 'お客様の入場を確認済みの予約です。',
  cancelled: '取り消された予約です。座席の確保は解除されています。',
  expired: '一時確保の期限を過ぎ、座席の確保が解除されています。',
}
const paymentStatusLabels: Record<string, string> = { paid: '支払済み', unpaid: '未払い', cancelled: '取消' }
const blankCustomer = () => ({ name: '', nameKana: '', email: '', tel: '' })
const message = (error: unknown) => error instanceof Error ? error.message : '処理に失敗しました。'
const dateTime = (value: string) => value.slice(0, 16).replace('T', ' ')
const yen = (value: number) => `¥${value.toLocaleString('ja-JP')}`
const sortSeats = (items: AdminSeat[]) => items.toSorted((a, b) => a.code.localeCompare(b.code, 'en', { numeric: true }))

export function ReservationsWorkspace() {
  const [meta, setMeta] = useState<ReservationMeta | null>(null)
  const [scheduleId, setScheduleId] = useState(0)
  const [selectedDate, setSelectedDate] = useState('')
  const [selectedMovieId, setSelectedMovieId] = useState('')
  const [seatData, setSeatData] = useState({ key: '', items: [] as AdminSeat[] })
  const [selectedNo, setSelectedNo] = useState('')
  const [selected, setSelected] = useState<AdminReservation | null>(null)
  const [mode, setMode] = useState<'view' | 'create' | 'edit'>('view')
  const [customer, setCustomer] = useState(blankCustomer())
  const [seatCodes, setSeatCodes] = useState<string[]>([])
  const [nextStatus, setNextStatus] = useState<ReservationStatus>('confirmed')
  const [tickets, setTickets] = useState<Record<string, number>>({})
  const [paymentMethod, setPaymentMethod] = useState('')
  const [couponCode, setCouponCode] = useState('')
  const [revision, setRevision] = useState(0)
  const [busy, setBusy] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [searchNo, setSearchNo] = useState('')
  const createKey = useRef('')
  const editorRef = useRef<HTMLElement>(null)
  const mapRef = useRef<HTMLElement>(null)
  const editorTrigger = useRef<HTMLElement | null>(null)
  const refresh = () => setRevision((value) => value + 1)
  const schedule = meta?.schedules.find((item) => item.id === scheduleId)
  const daySchedules = meta?.schedules.filter((item) => item.startAt.slice(0, 10) === selectedDate) || []
  const dayMovies = [...new Map(daySchedules.map((item) => [item.movieId, item.movieTitle])).entries()]
  const movieSchedules = daySchedules.filter((item) => item.movieId === selectedMovieId)
  const scheduleCounts = meta?.schedules.reduce<Record<string, number>>((counts, item) => {
    const day = item.startAt.slice(0, 10); counts[day] = (counts[day] || 0) + 1; return counts
  }, {}) || {}
  const seatsKey = `${scheduleId}:${revision}`
  const scheduleSeats = seatData.key === seatsKey ? seatData.items : []
  const seatsLoading = Boolean(scheduleId) && seatData.key !== seatsKey
  const editorOpen = mode !== 'view' || Boolean(selectedNo)
  const editingReservation = mode !== 'view'
  const canEditSeats = mode === 'create' || (mode === 'edit' && !selected?.seatLocked && (selected?.status === 'pending' || selected?.status === 'confirmed'))
  const highlightedSeats = mode === 'view' ? (selectedNo ? scheduleSeats.filter((seat) => seat.reservationNo === selectedNo).map((seat) => seat.code) : []) : seatCodes
  const requiredSeats = meta?.ticketTypes.reduce((sum, item) => sum + (tickets[item.code] || 0) * item.requiredSeats, 0) || 0

  useEffect(() => {
    let active = true
    getReservationMeta().then((data) => {
      if (!active) return
      setMeta(data)
      const first = data.schedules[0]
      setScheduleId(first?.id || 0)
      setSelectedDate(first?.startAt.slice(0, 10) || '')
      setSelectedMovieId(first?.movieId || '')
      setPaymentMethod(data.paymentMethods[0]?.code || '')
      setTickets({ [data.ticketTypes[0]?.code || 'adult']: 1 })
      setLoading(false)
    }).catch((err: unknown) => { if (active) { setError(message(err)); setLoading(false) } })
    return () => { active = false }
  }, [])

  useEffect(() => {
    if (!scheduleId) return
    let active = true
    getScheduleSeats(scheduleId).then((data) => { if (active) setSeatData({ key: seatsKey, items: sortSeats(data) }) })
      .catch((err: unknown) => { if (active) { setError(message(err)); setSeatData({ key: seatsKey, items: [] }) } })
    return () => { active = false }
  }, [scheduleId, revision, seatsKey])

  useEffect(() => {
    if (!selectedNo || mode !== 'view') return
    let active = true
    getReservation(selectedNo).then((data) => {
      if (!active) return
      setSelected(data); setCustomer(data.customer); setSeatCodes(data.seats); setNextStatus(data.status)
    }).catch((err: unknown) => { if (active) setError(message(err)) })
    return () => { active = false }
  }, [selectedNo, revision, mode])

  useEffect(() => {
    if (!editorOpen) return
    editorRef.current?.focus({ preventScroll: true })
    editorRef.current?.scrollIntoView({ block: 'nearest', behavior: 'instant' })
  }, [editorOpen, selectedNo, mode])

  function closeEditor() {
    if (busy) return
    setMode('view'); setSelectedNo(''); setSelected(null); setSeatCodes([]); setError('')
    requestAnimationFrame(() => editorTrigger.current?.focus())
  }

  function cancelEdit() {
    if (mode === 'create') { closeEditor(); return }
    if (selected) { setCustomer(selected.customer); setSeatCodes(selected.seats); setNextStatus(selected.status) }
    setMode('view'); setError('')
  }

  function createMode() {
    editorTrigger.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    setMode('create'); setSelectedNo(''); setSelected(null); setCustomer(blankCustomer()); setSeatCodes([])
    setTickets({ [meta?.ticketTypes[0]?.code || 'adult']: 1 }); setCouponCode(''); setError(''); createKey.current = ''
  }

  function chooseDate(day: string) {
    const first = meta?.schedules.find((item) => item.startAt.startsWith(day))
    if (!first) return
    setSelectedDate(day); setSelectedMovieId(first.movieId); setScheduleId(first.id)
    setSelectedNo(''); setSelected(null); setSeatCodes([]); setMode('view'); setError(''); setNotice('')
  }

  function chooseMovie(movieId: string) {
    const first = daySchedules.find((item) => item.movieId === movieId)
    if (!first) return
    setSelectedMovieId(movieId); setScheduleId(first.id)
    setSelectedNo(''); setSelected(null); setSeatCodes([]); setMode('view'); setError(''); setNotice('')
  }

  function toggleSeat(seat: AdminSeat) {
    if (busy) return
    if (mode === 'view') {
      if (seat.reservationNo) {
        editorTrigger.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
        if (selectedNo !== seat.reservationNo) setSelected(null)
        setSelectedNo(seat.reservationNo)
        if (selectedNo === seat.reservationNo) editorRef.current?.scrollIntoView({ block: 'nearest' })
      }
      return
    }
    if (!canEditSeats) return
    if (!seat.active || (seat.reservationNo && seat.reservationNo !== selectedNo)) return
    setSeatCodes((current) => current.includes(seat.code) ? current.filter((code) => code !== seat.code) : [...current, seat.code])
    createKey.current = ''
  }

  function setTicketQuantity(code: string, quantity: number, maximum: number) {
    const count = Number.isFinite(quantity) ? Math.min(maximum, Math.max(0, Math.trunc(quantity))) : 0
    setTickets((current) => ({ ...current, [code]: count }))
    createKey.current = ''
  }

  async function saveReservation(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const needed = mode === 'create' ? requiredSeats : selected?.seats.length || 0
    if ((mode === 'create' || canEditSeats) && (!schedule || needed < 1 || seatCodes.length !== needed)) {
      setError(`上映回を選び、券種に合う${needed}席を選択してください。`); return
    }
    setBusy(true); setError(''); setNotice('')
    try {
      if (mode === 'create' && schedule) {
        const key = createKey.current || crypto.randomUUID(); createKey.current = key
        const result = await createReservation({
          movieId: schedule.movieId, screen: schedule.screenId,
          date: schedule.startAt.slice(0, 10), start: schedule.startAt.slice(11, 16), end: schedule.endAt.slice(11, 16),
          seats: seatCodes, tickets, customer, paymentMethod, couponCode,
        }, key)
        setSelectedNo(result.reservationId); setMode('view'); setNotice(`予約 ${result.reservationId} を登録しました。`)
        createKey.current = ''
      } else if (mode === 'edit' && selected) {
        const seatsChanged = seatCodes.length !== selected.seats.length || seatCodes.some((code) => !selected.seats.includes(code))
        await updateReservation(selected.reservationNo, { customer, seats: seatsChanged ? seatCodes : undefined, status: nextStatus })
        setMode('view'); setNotice(`予約 ${selected.reservationNo} を更新しました。`)
      }
      refresh()
    } catch (err) { setError(message(err)) }
    finally { setBusy(false) }
  }

  async function handleCancelReservation() {
    if (!selected || !window.confirm(`予約 ${selected.reservationNo} を取り消しますか？座席は再販売可能になります。`)) return
    setBusy(true); setError(''); setNotice('')
    try { await cancelReservation(selected.reservationNo); setNotice('予約を取り消しました。'); setMode('view'); refresh() }
    catch (err) { setError(message(err)) }
    finally { setBusy(false) }
  }

  async function handleSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    // 全角や小文字で入力された予約番号も受け付ける。
    const no = searchNo.normalize('NFKC').trim().toUpperCase()
    if (!/^R\d{10}$/.test(no)) {
      // 前に表示した予約を残すと、別のお客様の予約を操作するおそれがある。
      setSelectedNo(''); setSelected(null); setSeatCodes([]); setNotice('')
      setError('予約番号は「R」と数字10桁で入力してください。'); return
    }
    editorTrigger.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    setBusy(true); setError(''); setNotice('')
    try {
      const found = await getReservation(no)
      const target = meta?.schedules.find((item) => item.id === found.scheduleId)
      if (target) {
        setSelectedDate(target.startAt.slice(0, 10)); setSelectedMovieId(target.movieId); setScheduleId(target.id)
      }
      setSearchNo(no); setSelectedNo(no); setSelected(found); setSeatCodes(found.seats)
      refresh()
    } catch (err) { setSelectedNo(''); setSelected(null); setSeatCodes([]); setError(message(err)) }
    finally { setBusy(false) }
  }

  const activeCount = scheduleSeats.filter((seat) => seat.active).length
  const reservedCount = scheduleSeats.filter((seat) => seat.reservationNo).length

  return <AdminLayout active="reservations" eyebrow="ADMIN / RESERVATIONS" title={ADMIN_SCREEN_NAMES.reservations}
    actions={<button className="admin-btn admin-btn--primary" type="button" disabled={!schedule || busy || editingReservation} onClick={createMode}>＋ 予約を登録</button>}>
    <div className="reservation-workspace">
    {error && !editingReservation && <p className="admin-alert admin-alert--error" role="alert">{error}</p>}
    {notice && <p className="admin-alert admin-alert--success" role="status">{notice}</p>}
    {!meta && loading && <div className="admin-card admin-state">読み込み中…</div>}
    {meta && <>
      <form className="admin-card reservation-search" role="search" onSubmit={handleSearch}>
        <label>予約番号<input value={searchNo} maxLength={20} autoComplete="off" placeholder="R0000000000" disabled={busy || editingReservation}
          onChange={(event) => setSearchNo(event.target.value)} /></label>
        <button className="admin-btn admin-btn--primary" type="submit" disabled={busy || editingReservation}>検索</button>
      </form>
      <section className="admin-card reservation-showing-controls" aria-label="上映回を選択">
        <ReservationDatePicker value={selectedDate} counts={scheduleCounts} disabled={!schedule || busy || editingReservation} onChange={chooseDate} />
        <label>作品<select value={selectedMovieId} disabled={!dayMovies.length || busy || editingReservation} onChange={(event) => chooseMovie(event.target.value)}>
          {!dayMovies.length && <option value="">上映作品なし</option>}
          {dayMovies.map(([id, title]) => <option key={id} value={id}>{title}</option>)}</select></label>
        <label>上映回・スクリーン<select value={scheduleId} disabled={!movieSchedules.length || busy || editingReservation}
          onChange={(event) => { setScheduleId(Number(event.target.value)); setSelectedNo(''); setSelected(null); setSeatCodes([]); setError('') }}>
          {!movieSchedules.length && <option value={0}>上映回なし</option>}
          {movieSchedules.map((item) => <option key={item.id} value={item.id}>{item.startAt.slice(11, 16)}〜{item.endAt.slice(11, 16)} · {item.screenName}</option>)}
        </select></label>
        {editingReservation && <p className="reservation-control-note">上映回を変更する場合は、予約の入力をキャンセルしてください。</p>}
      </section>
      <div className="reservation-grid">
        <section className="admin-card reservation-map" aria-label="座席図" ref={mapRef} tabIndex={-1}>
          <div className="reservation-heading"><div><h2>座席図</h2><p>{schedule ? `${schedule.movieTitle} · ${schedule.screenName}` : '上映回を選択してください'}</p></div>
            <button className="admin-btn admin-btn--secondary admin-btn--sm" type="button" disabled={busy || seatsLoading} onClick={refresh}>更新</button></div>
          {schedule && <>
            <div className="reservation-map-summary" aria-live="polite">
              {seatsLoading ? <span>座席を読み込み中…</span> : <><span>空席 <strong>{Math.max(0, activeCount - reservedCount)}</strong><small>席</small></span>
                <span>予約中 <strong>{reservedCount}</strong><small>席</small></span><span>有効座席 {activeCount}席</span></>}
            </div>
            <p className="reservation-map-help">{canEditSeats ? `座席を選択してください。選択 ${seatCodes.length} / 必要 ${mode === 'create' ? requiredSeats : selected?.seats.length || 0}席` : mode === 'edit' ? 'この予約の座席は変更できません。' : '予約中の座席を選ぶと、予約詳細を確認できます。'}</p>
            {seatsLoading ? <div className="reservation-map-loading" role="status">座席図を読み込んでいます…</div> : scheduleSeats.length ?
              <ReservationSeatMap seats={scheduleSeats} screenId={schedule.screenId} selectedCodes={highlightedSeats}
                canSelect={(seat) => !busy && (mode === 'view' ? Boolean(seat.reservationNo) : canEditSeats && seat.active && (!seat.reservationNo || seat.reservationNo === selectedNo))}
                onSelect={toggleSeat} /> : <p className="reservation-empty">座席がありません。</p>}
          </>}
          {!schedule && <p className="reservation-empty">登録されている上映回がありません。</p>}
        </section>
        <section className={`admin-card reservation-editor${editorOpen ? ' is-open' : ' is-idle'}`} aria-label="予約詳細と編集" ref={editorRef} tabIndex={-1}>
          <div className="reservation-heading"><h2>{mode === 'create' ? '予約登録' : mode === 'edit' ? '予約編集' : '予約詳細'}</h2>
            {editorOpen && <button type="button" className="admin-btn admin-btn--secondary admin-btn--sm" disabled={busy} onClick={editingReservation ? cancelEdit : closeEditor}>{editingReservation ? 'キャンセル' : '閉じる'}</button>}</div>
          {mode === 'view' && !selected && <div className="reservation-editor-empty"><span aria-hidden="true">⌖</span>
            <p>{selectedNo ? '予約を読み込んでいます…' : '予約を選択してください'}</p>
            {!selectedNo && <small>座席図の予約中の座席を選ぶと、<br />予約者情報や座席を確認・編集できます。</small>}</div>}
          {mode === 'view' && selected && <><dl className="reservation-details">
            <div><dt>予約番号</dt><dd>{selected.reservationNo}</dd></div><div><dt>予約状況</dt><dd><span className={`reservation-status reservation-status--${selected.status}`}>{labels[selected.status]}</span></dd></div>
            <div><dt>予約者</dt><dd>{selected.customer.name}（{selected.customer.nameKana}）</dd></div>
            <div><dt>メール</dt><dd>{selected.customer.email}</dd></div><div><dt>電話</dt><dd>{selected.customer.tel}</dd></div>
            <div><dt>上映</dt><dd>{dateTime(selected.startAt)} · {selected.screenName}</dd></div>
            <div><dt>座席</dt><dd>{selected.seats.join(' / ') || '—'}</dd></div>
            <div><dt>券種</dt><dd>{selected.tickets?.map((ticket) => `${ticket.name} × ${ticket.count}`).join(' / ') || '—'}</dd></div>
            <div><dt>支払</dt><dd>{selected.paymentMethod || '記録なし'} · {paymentStatusLabels[selected.paymentStatus] || selected.paymentStatus || '記録なし'} · {yen(selected.amount)}</dd></div>
          </dl><p className="reservation-note">{statusDescriptions[selected.status]}</p><div className="reservation-actions"><button className="admin-btn admin-btn--secondary" type="button" disabled={busy} onClick={() => setMode('edit')}>編集</button>
            {(selected.status === 'pending' || selected.status === 'confirmed') && <button className="admin-btn admin-btn--danger" type="button" disabled={busy} onClick={handleCancelReservation}>予約を取り消す</button>}</div>
            <p className="reservation-note">取消後も履歴は残ります。支払済みの返金は自動では行われません。</p></>}
          {(mode === 'create' || mode === 'edit') && <form className="reservation-form" onSubmit={saveReservation}>
            {error && <p className="admin-alert admin-alert--error" role="alert">{error}</p>}
            <fieldset disabled={busy}>
            <div className="reservation-selection-note"><span>{canEditSeats ? `座席 ${seatCodes.length} / ${mode === 'create' ? requiredSeats : selected?.seats.length || 0}席` : selected?.seatLocked ? '発券済みのため座席変更不可' : '座席変更不可'}</span>
              {canEditSeats && <button type="button" className="admin-link" onClick={() => { mapRef.current?.focus(); mapRef.current?.scrollIntoView({ block: 'start' }) }}>座席図へ</button>}
              <small>{seatCodes.join(' / ') || '座席図から空席を選択してください。'}</small></div>
            <div className="reservation-form-grid">
              <label>氏名<input required maxLength={40} value={customer.name} onChange={(event) => { setCustomer({ ...customer, name: event.target.value }); createKey.current = '' }} /></label>
              <label>氏名かな<input required maxLength={60} value={customer.nameKana} onChange={(event) => { setCustomer({ ...customer, nameKana: event.target.value }); createKey.current = '' }} /></label>
              <label>メール<input required type="email" maxLength={254} value={customer.email} onChange={(event) => { setCustomer({ ...customer, email: event.target.value }); createKey.current = '' }} /></label>
              <label>電話<input required inputMode="numeric" maxLength={15} placeholder="ハイフンなし" value={customer.tel} onChange={(event) => { setCustomer({ ...customer, tel: event.target.value }); createKey.current = '' }} /></label>
            </div>
            {mode === 'create' && <><div className="reservation-ticket-heading"><h3>券種・枚数</h3><span>合計6席まで</span></div>
              <div className="reservation-ticket-list">{meta.ticketTypes.map((ticket) => {
                const count = tickets[ticket.code] || 0
                const seatsPerTicket = Math.max(1, ticket.requiredSeats)
                const maximum = Math.min(6, Math.floor((6 - requiredSeats + count * seatsPerTicket) / seatsPerTicket))
                return <div className={`reservation-ticket-row${count > 0 ? ' has-quantity' : ''}`} key={ticket.code}>
                  <label className="reservation-ticket-info" htmlFor={`ticket-count-${ticket.code}`}>
                    <span>{ticket.name}</span><small>{yen(ticket.price)} · 1枚で{ticket.requiredSeats}席</small>
                  </label>
                  <div className="reservation-ticket-counter" role="group" aria-label={`${ticket.name}の枚数`}>
                    <button type="button" aria-label={`${ticket.name}を1枚減らす`} disabled={count <= 0}
                      onClick={() => setTicketQuantity(ticket.code, count - 1, maximum)}>−</button>
                    <input id={`ticket-count-${ticket.code}`} type="number" inputMode="numeric" min={0} max={maximum} step={1}
                      aria-label={`${ticket.name}の枚数`} value={count}
                      onChange={(event) => setTicketQuantity(ticket.code, event.currentTarget.valueAsNumber, maximum)} />
                    <span aria-hidden="true">枚</span>
                    <button type="button" aria-label={`${ticket.name}を1枚増やす`} disabled={count >= maximum}
                      onClick={() => setTicketQuantity(ticket.code, count + 1, maximum)}>＋</button>
                  </div>
                </div>
              })}</div>
              <p className="reservation-ticket-summary" aria-live="polite">選択した券種に必要な座席 <strong>{requiredSeats}席</strong> ／ 選択済み {seatCodes.length}席</p>
              <label>支払方法<select value={paymentMethod} onChange={(event) => { setPaymentMethod(event.target.value); createKey.current = '' }}>
                {meta.paymentMethods.map((item) => <option key={item.code} value={item.code}>{item.name}</option>)}</select></label>
              <label>クーポンコード（任意）<input maxLength={20} value={couponCode} onChange={(event) => { setCouponCode(event.target.value.toUpperCase()); createKey.current = '' }} /></label></>}
            {mode === 'edit' && selected && <div className="reservation-progress">
              <h3>予約の進行状況</h3>
              <p>現在：<span className={`reservation-status reservation-status--${selected.status}`}>{labels[selected.status]}</span></p>
              <p className="reservation-progress-description">{statusDescriptions[selected.status]}</p>
              {selected.status === 'pending' && <>
                <label className="reservation-progress-action">
                  <input type="checkbox" checked={nextStatus !== selected.status} aria-describedby="reservation-progress-help"
                    onChange={(event) => setNextStatus(event.target.checked ? 'confirmed' : 'pending')} />
                  <span>支払いを確認し、予約を確定する</span>
                </label>
                <p className="reservation-progress-help" id="reservation-progress-help">
                  入金を確認できた場合に選択してください。
                  「変更を保存」で反映されます。チェックしなければ現在の状況を維持します。
                </p>
              </>}
            </div>}
            <div className="reservation-actions"><button className="admin-btn admin-btn--primary" disabled={busy || seatsLoading} type="submit">{busy ? '保存中…' : mode === 'create' ? '予約を登録' : '変更を保存'}</button>
              <button className="admin-btn admin-btn--secondary" type="button" onClick={cancelEdit}>キャンセル</button></div>
            </fieldset>
          </form>}
        </section>
      </div>
    </>}
    </div>
  </AdminLayout>
}
