import { useEffect, useRef, useState, type FormEvent } from 'react'
import { SCREEN_SEAT_LAYOUTS, rowLabel } from '../../../data/seatLayout'
import { AdminLayout } from '../../components/AdminLayout'
import {
  cancelAdminReservation, createAdminReservation, createAdminSeat, deleteAdminSeat,
  getAdminReservation, getReservationMeta, getScheduleSeats, listAdminReservations,
  listAdminSeats, updateAdminReservation, updateAdminSeat,
  type AdminReservation, type AdminSeat, type ReservationMeta, type ReservationStatus,
} from '../../reservationApi'
import './reservations.css'

const labels: Record<ReservationStatus, string> = {
  pending: '仮予約', confirmed: '確定', cancelled: '取消', used: '入場済み', expired: '期限切れ',
}
const blankCustomer = () => ({ name: '', nameKana: '', email: '', tel: '' })
const message = (error: unknown) => error instanceof Error ? error.message : '処理に失敗しました。'
const dateTime = (value: string) => value.slice(0, 16).replace('T', ' ')
const yen = (value: number) => `¥${value.toLocaleString('ja-JP')}`
const sortSeats = (items: AdminSeat[]) => items.sort((a, b) => a.code.localeCompare(b.code, 'en', { numeric: true }))
const weekdays = ['月', '火', '水', '木', '金', '土', '日']
const monthLabel = (month: string) => `${Number(month.slice(0, 4))}年${Number(month.slice(5, 7))}月`
const shiftMonth = (month: string, change: number) => {
  const date = new Date(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 1 + change, 1)
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`
}
const calendarDays = (month: string) => {
  if (!month) return []
  const year = Number(month.slice(0, 4)); const monthIndex = Number(month.slice(5, 7)) - 1
  const leading = (new Date(year, monthIndex, 1).getDay() + 6) % 7
  const count = new Date(year, monthIndex + 1, 0).getDate()
  return [...Array(leading).fill(''), ...Array.from({ length: count }, (_, index) =>
    `${month}-${String(index + 1).padStart(2, '0')}`)] as string[]
}

export function ReservationsWorkspace() {
  const [tab, setTab] = useState<'reservations' | 'seats'>('reservations')
  const [meta, setMeta] = useState<ReservationMeta | null>(null)
  const [scheduleId, setScheduleId] = useState(0)
  const [selectedDate, setSelectedDate] = useState('')
  const [calendarMonth, setCalendarMonth] = useState('')
  const [selectedMovieId, setSelectedMovieId] = useState('')
  const [screenId, setScreenId] = useState('')
  const [status, setStatus] = useState('')
  const [query, setQuery] = useState('')
  const [search, setSearch] = useState('')
  const [reservations, setReservations] = useState<AdminReservation[]>([])
  const [scheduleSeats, setScheduleSeats] = useState<AdminSeat[]>([])
  const [masterSeats, setMasterSeats] = useState<AdminSeat[]>([])
  const [selectedNo, setSelectedNo] = useState('')
  const [selected, setSelected] = useState<AdminReservation | null>(null)
  const [mode, setMode] = useState<'view' | 'create' | 'edit'>('view')
  const [customer, setCustomer] = useState(blankCustomer())
  const [seatCodes, setSeatCodes] = useState<string[]>([])
  const [nextStatus, setNextStatus] = useState<ReservationStatus>('confirmed')
  const [tickets, setTickets] = useState<Record<string, number>>({})
  const [paymentMethod, setPaymentMethod] = useState('')
  const [couponCode, setCouponCode] = useState('')
  const [editingSeat, setEditingSeat] = useState<AdminSeat | null>(null)
  const [seatCode, setSeatCode] = useState('')
  const [seatActive, setSeatActive] = useState(true)
  const [revision, setRevision] = useState(0)
  const [busy, setBusy] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const createKey = useRef('')
  const refresh = () => setRevision((value) => value + 1)
  const schedule = meta?.schedules.find((item) => item.id === scheduleId)
  const daySchedules = meta?.schedules.filter((item) => item.startAt.slice(0, 10) === selectedDate) || []
  const dayMovies = [...new Map(daySchedules.map((item) => [item.movieId, item.movieTitle])).entries()]
  const movieSchedules = daySchedules.filter((item) => item.movieId === selectedMovieId)
  const scheduleCounts = meta?.schedules.reduce<Record<string, number>>((counts, item) => {
    const day = item.startAt.slice(0, 10); counts[day] = (counts[day] || 0) + 1; return counts
  }, {}) || {}
  const screenNumber = Number(schedule?.screenId.match(/\d+$/)?.[0])
  const capacity = screenNumber >= 1 && screenNumber <= 3 ? 200 : screenNumber >= 4 && screenNumber <= 5 ? 120 : 70
  const layout = SCREEN_SEAT_LAYOUTS[capacity]
  const seatsByCode = new Map(scheduleSeats.map((seat) => [seat.code, seat]))
  const mappedCodes = new Set<string>()
  const requiredSeats = meta?.ticketTypes.reduce((sum, item) => sum + (tickets[item.code] || 0) * item.requiredSeats, 0) || 0

  useEffect(() => {
    let active = true
    getReservationMeta().then((data) => {
      if (!active) return
      setMeta(data)
      const first = data.schedules[0]
      setScheduleId(first?.id || 0)
      setSelectedDate(first?.startAt.slice(0, 10) || '')
      setCalendarMonth(first?.startAt.slice(0, 7) || '')
      setSelectedMovieId(first?.movieId || '')
      setScreenId(data.screens[0]?.id || '')
      setPaymentMethod(data.paymentMethods[0]?.code || '')
      setTickets({ [data.ticketTypes[0]?.code || 'adult']: 1 })
      setLoading(false)
    }).catch((err: unknown) => { if (active) { setError(message(err)); setLoading(false) } })
    return () => { active = false }
  }, [])

  useEffect(() => {
    if (!meta) return
    let active = true
    listAdminReservations({ scheduleId: scheduleId || undefined, status, q: search })
      .then((data) => { if (active) { setReservations(data); setLoading(false) } })
      .catch((err: unknown) => { if (active) { setError(message(err)); setLoading(false) } })
    return () => { active = false }
  }, [meta, scheduleId, status, search, revision])

  useEffect(() => {
    if (!scheduleId) return
    let active = true
    getScheduleSeats(scheduleId).then((data) => { if (active) setScheduleSeats(sortSeats(data)) })
      .catch((err: unknown) => { if (active) setError(message(err)) })
    return () => { active = false }
  }, [scheduleId, revision])

  useEffect(() => {
    if (!selectedNo) return
    let active = true
    getAdminReservation(selectedNo).then((data) => {
      if (!active) return
      setSelected(data); setCustomer(data.customer); setSeatCodes(data.seats); setNextStatus(data.status)
    }).catch((err: unknown) => { if (active) setError(message(err)) })
    return () => { active = false }
  }, [selectedNo, revision])

  useEffect(() => {
    if (!screenId) return
    let active = true
    listAdminSeats(screenId).then((data) => { if (active) setMasterSeats(sortSeats(data)) })
      .catch((err: unknown) => { if (active) setError(message(err)) })
    return () => { active = false }
  }, [screenId, revision])

  function createMode() {
    setMode('create'); setSelectedNo(''); setSelected(null); setCustomer(blankCustomer()); setSeatCodes([])
    setTickets({ [meta?.ticketTypes[0]?.code || 'adult']: 1 }); setCouponCode(''); setError(''); createKey.current = ''
  }

  function chooseReservation(item: AdminReservation) {
    setSelectedNo(item.reservationNo); setSelected(null); setMode('view'); setError('')
    setScheduleId(item.scheduleId)
    const chosen = meta?.schedules.find((entry) => entry.id === item.scheduleId)
    if (chosen) { setSelectedDate(chosen.startAt.slice(0, 10)); setCalendarMonth(chosen.startAt.slice(0, 7)); setSelectedMovieId(chosen.movieId) }
  }

  function chooseDate(day: string) {
    const first = meta?.schedules.find((item) => item.startAt.startsWith(day))
    if (!first) return
    setSelectedDate(day); setSelectedMovieId(first.movieId); setScheduleId(first.id)
    setSelectedNo(''); setSelected(null); setSeatCodes([]); setMode('view')
  }

  function chooseMovie(movieId: string) {
    const first = daySchedules.find((item) => item.movieId === movieId)
    if (!first) return
    setSelectedMovieId(movieId); setScheduleId(first.id)
    setSelectedNo(''); setSelected(null); setSeatCodes([]); setMode('view')
  }

  function toggleSeat(seat: AdminSeat) {
    if (mode === 'view') { if (seat.reservationNo) { setSelected(null); setSelectedNo(seat.reservationNo) }; return }
    if (!seat.active || (seat.reservationNo && seat.reservationNo !== selectedNo)) return
    setSeatCodes((current) => current.includes(seat.code) ? current.filter((code) => code !== seat.code) : [...current, seat.code])
    createKey.current = ''
  }

  async function saveReservation(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (mode === 'create' && (!schedule || requiredSeats < 1 || seatCodes.length !== requiredSeats)) {
      setError(`上映回を選び、券種に合う${requiredSeats}席を選択してください。`); return
    }
    setBusy(true); setError(''); setNotice('')
    try {
      if (mode === 'create' && schedule) {
        const key = createKey.current || crypto.randomUUID(); createKey.current = key
        const result = await createAdminReservation({
          movieId: schedule.movieId, screen: schedule.screenId,
          date: schedule.startAt.slice(0, 10), start: schedule.startAt.slice(11, 16), end: schedule.endAt.slice(11, 16),
          seats: seatCodes, tickets, customer, paymentMethod, couponCode,
        }, key)
        setSelectedNo(result.reservationId); setMode('view'); setNotice(`予約 ${result.reservationId} を登録しました。`)
        createKey.current = ''
      } else if (mode === 'edit' && selected) {
        const seatsChanged = seatCodes.length !== selected.seats.length || seatCodes.some((code) => !selected.seats.includes(code))
        await updateAdminReservation(selected.reservationNo, { customer, seats: seatsChanged ? seatCodes : undefined, status: nextStatus })
        setMode('view'); setNotice(`予約 ${selected.reservationNo} を更新しました。`)
      }
      refresh()
    } catch (err) { setError(message(err)) }
    finally { setBusy(false) }
  }

  async function cancelReservation() {
    if (!selected || !window.confirm(`予約 ${selected.reservationNo} を取り消しますか？座席は再販売可能になります。`)) return
    setBusy(true); setError(''); setNotice('')
    try { await cancelAdminReservation(selected.reservationNo); setNotice('予約を取り消しました。'); setMode('view'); refresh() }
    catch (err) { setError(message(err)) }
    finally { setBusy(false) }
  }

  async function saveSeat(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError(''); setNotice('')
    try {
      const input = { screenId, code: seatCode.trim().toUpperCase(), active: seatActive }
      if (editingSeat) await updateAdminSeat(editingSeat.id, input)
      else await createAdminSeat(input)
      setNotice(`座席 ${input.code} を保存しました。`); setEditingSeat(null); setSeatCode(''); setSeatActive(true); refresh()
    } catch (err) { setError(message(err)) }
    finally { setBusy(false) }
  }

  async function removeSeat() {
    if (!editingSeat || !window.confirm(`座席 ${editingSeat.code} を削除しますか？`)) return
    setBusy(true); setError(''); setNotice('')
    try { await deleteAdminSeat(editingSeat.id); setNotice('座席を削除しました。'); setEditingSeat(null); setSeatCode(''); refresh() }
    catch (err) { setError(message(err)) }
    finally { setBusy(false) }
  }

  const activeCount = scheduleSeats.filter((seat) => seat.active).length
  const reservedCount = scheduleSeats.filter((seat) => seat.reservationNo).length

  return <AdminLayout active="reservations" eyebrow="ADMIN / RESERVATIONS" title="座席/予約管理"
    actions={tab === 'reservations' ? <button className="admin-btn admin-btn--primary" type="button" onClick={createMode}>＋ 予約を登録</button> : undefined}>
    <div className="reservation-tabs" role="tablist" aria-label="管理対象">
      <button type="button" role="tab" aria-selected={tab === 'reservations'} onClick={() => setTab('reservations')}>上映回と予約</button>
      <button type="button" role="tab" aria-selected={tab === 'seats'} onClick={() => setTab('seats')}>座席マスタ</button>
    </div>
    {error && <p className="admin-alert admin-alert--error" role="alert">{error}</p>}
    {notice && <p className="admin-alert admin-alert--success" role="status">{notice}</p>}
    {!meta && loading && <div className="admin-card admin-state">読み込み中…</div>}
    {meta && tab === 'reservations' && <>
      <section className="admin-card reservation-calendar-panel" aria-label="上映回を選択">
        <div className="reservation-calendar">
          <div className="reservation-calendar-heading"><h2>上映日</h2><div className="reservation-calendar-nav">
            <button type="button" aria-label="前月" onClick={() => setCalendarMonth(shiftMonth(calendarMonth, -1))}>‹</button>
            <strong>{monthLabel(calendarMonth)}</strong>
            <button type="button" aria-label="翌月" onClick={() => setCalendarMonth(shiftMonth(calendarMonth, 1))}>›</button>
          </div></div>
          <div className="reservation-calendar-grid">{weekdays.map((day) => <span className="reservation-weekday" key={day}>{day}</span>)}
            {calendarDays(calendarMonth).map((day, index) => day ? <button type="button" key={day} disabled={!scheduleCounts[day]}
              className={day === selectedDate ? 'is-current' : ''} aria-pressed={day === selectedDate} onClick={() => chooseDate(day)}>
              <span>{Number(day.slice(8, 10))}</span>{scheduleCounts[day] && <small>{scheduleCounts[day]}回</small>}</button>
              : <span key={`blank-${index}`} />)}</div>
        </div>
        <div className="reservation-showtimes"><h2>{selectedDate ? `${Number(selectedDate.slice(5, 7))}月${Number(selectedDate.slice(8, 10))}日の上映` : '上映回'}</h2>
          {dayMovies.length ? <><div className="reservation-movie-options" aria-label="作品を選択">{dayMovies.map(([id, title]) =>
            <button type="button" key={id} aria-pressed={id === selectedMovieId} className={id === selectedMovieId ? 'is-current' : ''}
              onClick={() => chooseMovie(id)}>{title}</button>)}</div>
            <div className="reservation-time-options" aria-label="上映時刻を選択">{movieSchedules.map((item) =>
              <button type="button" key={item.id} aria-pressed={item.id === scheduleId} className={item.id === scheduleId ? 'is-current' : ''}
                onClick={() => { setScheduleId(item.id); setSelectedNo(''); setSelected(null); setSeatCodes([]); setMode('view') }}>
                <strong>{item.startAt.slice(11, 16)}</strong><span>{item.screenName}</span></button>)}</div></>
            : <p className="reservation-empty">この日の上映はありません。</p>}</div>
      </section>
      <section className="admin-card reservation-controls" aria-label="予約の絞り込み">
        <label>状態<select value={status} onChange={(event) => setStatus(event.target.value)}><option value="">すべて</option>
          {(Object.keys(labels) as ReservationStatus[]).map((key) => <option key={key} value={key}>{labels[key]}</option>)}
        </select></label>
        <form onSubmit={(event) => { event.preventDefault(); setSearch(query.trim()) }}><label htmlFor="reservation-search">予約番号・氏名・メール</label>
          <div className="reservation-search"><input id="reservation-search" value={query} maxLength={100} onChange={(event) => setQuery(event.target.value)} />
            <button type="submit" className="admin-btn admin-btn--secondary">検索</button></div></form>
      </section>
        <section className="admin-card reservation-map" aria-label="座席図">
          <div className="reservation-heading"><div><h2>座席図</h2><p>{schedule ? `${dateTime(schedule.startAt)} · ${schedule.movieTitle} · ${schedule.screenName}` : '上映回を選択してください'}</p></div>
            <button className="admin-btn admin-btn--secondary admin-btn--sm" type="button" onClick={refresh}>更新</button></div>
          {schedule && <><p className="reservation-counts">有効 {activeCount}席 / 予約中 {reservedCount}席 / 空席 {Math.max(0, activeCount - reservedCount)}席</p>
            <div className="reservation-screen">SCREEN</div>
            <div className={`reservation-seatmap${seatCodes.length && mode !== 'view' ? ' has-selection' : ''}`}
              style={{ maxWidth: `${layout.columns * 36 + (layout.colBlocks.length - 1) * 28 + 68}px` }}>
              {Array.from({ length: layout.rows }, (_, rowIndex) => {
                const row = rowLabel(rowIndex)
                const aisleAfter = layout.rowBlocks.slice(0, -1).reduce<number[]>((positions, block) => {
                  positions.push((positions.at(-1) || 0) + block); return positions
                }, []).includes(rowIndex + 1)
                const gridTemplate = layout.colBlocks.map((block) => `repeat(${block}, minmax(0, 1fr))`).join(' minmax(6px, var(--seat-aisle)) ')
                let column = 0
                return <div className={`seat-row${aisleAfter ? ' seat-row--aisle-after' : ''}`} key={row}>
                  <span className="seat-row-label">{row}</span><div className="seat-row-grid" style={{ gridTemplateColumns: gridTemplate }}>
                    {layout.colBlocks.map((block, blockIndex) => <div className="reservation-seat-block" key={blockIndex} style={{ display: 'contents' }}>
                      {blockIndex > 0 && <i className="seat-aisle" aria-hidden="true" />}
                      {Array.from({ length: block }, () => {
                        const code = `${row}${++column}`; mappedCodes.add(code)
                        const seat = seatsByCode.get(code)
                        return seat ? <button type="button" key={code} title={`${code}${seat.reservationNo ? ` · ${seat.reservationNo}` : ''}`}
                          aria-label={`${code} ${!seat.active ? '販売停止' : seat.reservationNo ? '予約中' : '空席'}`}
                          aria-pressed={mode !== 'view' && seatCodes.includes(code)}
                          className={`seat-button${!seat.active ? ' is-inactive' : seat.reservationNo && (mode === 'view' || !seatCodes.includes(code)) ? ' unavailable' : ''}${mode !== 'view' && seatCodes.includes(code) ? ' selected' : ''}`}
                          disabled={mode !== 'view' && (!seat.active || Boolean(seat.reservationNo && seat.reservationNo !== selectedNo))}
                          onClick={() => toggleSeat(seat)}>{code}</button>
                          : <span className="reservation-seat-missing" key={code} aria-hidden="true" />
                      })}</div>)}
                  </div><span className="seat-row-label">{row}</span>
                </div>
              })}</div>
            {scheduleSeats.some((seat) => !mappedCodes.has(seat.code)) && <div className="reservation-extra-seats"><strong>追加座席</strong>
              {scheduleSeats.filter((seat) => !mappedCodes.has(seat.code)).map((seat) => <button type="button" key={seat.id}
                className={`seat-button${!seat.active ? ' is-inactive' : seat.reservationNo && (mode === 'view' || !seatCodes.includes(seat.code)) ? ' unavailable' : ''}${mode !== 'view' && seatCodes.includes(seat.code) ? ' selected' : ''}`}
                disabled={mode !== 'view' && (!seat.active || Boolean(seat.reservationNo && seat.reservationNo !== selectedNo))}
                onClick={() => toggleSeat(seat)}>{seat.code}</button>)}</div>}
            <div className="seat-legend"><span><i className="legend-free" />空席</span><span><i className="legend-selected" />選択中</span>
              <span><i className="legend-unavailable" />予約中</span><span><i className="legend-inactive" />販売停止</span></div></>}
        </section>
        {(mode !== 'view' || selected) && <section className="admin-card reservation-editor" aria-label="予約詳細と編集">
          <div className="reservation-heading"><h2>{mode === 'create' ? '予約登録' : mode === 'edit' ? '予約編集' : '予約詳細'}</h2></div>
          {mode === 'view' && !selected && <p className="reservation-empty">一覧または座席図から予約を選択してください。</p>}
          {mode === 'view' && selected && <><dl className="reservation-details">
            <div><dt>予約番号</dt><dd>{selected.reservationNo}</dd></div><div><dt>状態</dt><dd>{labels[selected.status]}</dd></div>
            <div><dt>予約者</dt><dd>{selected.customer.name}（{selected.customer.nameKana}）</dd></div>
            <div><dt>メール</dt><dd>{selected.customer.email}</dd></div><div><dt>電話</dt><dd>{selected.customer.tel}</dd></div>
            <div><dt>上映</dt><dd>{dateTime(selected.startAt)} · {selected.screenName}</dd></div>
            <div><dt>座席</dt><dd>{selected.seats.join(' / ') || '—'}</dd></div>
            <div><dt>券種</dt><dd>{selected.tickets?.map((ticket) => `${ticket.name} × ${ticket.count}`).join(' / ') || '—'}</dd></div>
            <div><dt>支払</dt><dd>{selected.paymentMethod || '記録なし'} · {selected.paymentStatus || '記録なし'} · {yen(selected.amount)}</dd></div>
          </dl><div className="reservation-actions"><button className="admin-btn admin-btn--secondary" type="button" onClick={() => setMode('edit')}>編集</button>
            {(selected.status === 'pending' || selected.status === 'confirmed') && <button className="admin-btn admin-btn--danger" type="button" disabled={busy} onClick={cancelReservation}>予約を取り消す</button>}</div>
            <p className="reservation-note">取消後も履歴は残ります。支払済みの返金は自動では行われません。</p></>}
          {(mode === 'create' || mode === 'edit') && <form className="reservation-form" onSubmit={saveReservation}>
            <div className="reservation-form-grid">
              <label>氏名<input required maxLength={40} value={customer.name} onChange={(event) => { setCustomer({ ...customer, name: event.target.value }); createKey.current = '' }} /></label>
              <label>氏名かな<input required maxLength={60} value={customer.nameKana} onChange={(event) => { setCustomer({ ...customer, nameKana: event.target.value }); createKey.current = '' }} /></label>
              <label>メール<input required type="email" maxLength={254} value={customer.email} onChange={(event) => { setCustomer({ ...customer, email: event.target.value }); createKey.current = '' }} /></label>
              <label>電話<input required inputMode="numeric" maxLength={15} placeholder="ハイフンなし" value={customer.tel} onChange={(event) => { setCustomer({ ...customer, tel: event.target.value }); createKey.current = '' }} /></label>
            </div>
            {mode === 'create' && <><h3>券種</h3><div className="reservation-ticket-list">{meta.ticketTypes.map((ticket) => <label key={ticket.code}>
              <span>{ticket.name} · {yen(ticket.price)} · {ticket.requiredSeats}席</span><input type="number" min={0} max={6} value={tickets[ticket.code] || 0}
                onChange={(event) => { setTickets({ ...tickets, [ticket.code]: Number(event.target.value) }); createKey.current = '' }} /></label>)}</div>
              <p className="reservation-note">必要 {requiredSeats}席 / 選択 {seatCodes.length}席</p>
              <label>支払方法<select value={paymentMethod} onChange={(event) => { setPaymentMethod(event.target.value); createKey.current = '' }}>
                {meta.paymentMethods.map((item) => <option key={item.code} value={item.code}>{item.name}</option>)}</select></label>
              <label>クーポンコード（任意）<input maxLength={20} value={couponCode} onChange={(event) => { setCouponCode(event.target.value.toUpperCase()); createKey.current = '' }} /></label></>}
            {mode === 'edit' && selected && <><p className="reservation-note">座席図で変更できます。現在 {seatCodes.length}席選択中です。</p>
              <label>状態<select value={nextStatus} onChange={(event) => setNextStatus(event.target.value as ReservationStatus)}>
                <option value={selected.status}>{labels[selected.status]}</option>
                {selected.status === 'pending' && <option value="confirmed">支払確認・確定</option>}
                {selected.status === 'confirmed' && <option value="used">入場済みにする</option>}
              </select></label></>}
            <div className="reservation-actions"><button className="admin-btn admin-btn--primary" disabled={busy} type="submit">{busy ? '保存中…' : mode === 'create' ? '予約を登録' : '変更を保存'}</button>
              <button className="admin-btn admin-btn--secondary" type="button" onClick={() => setMode('view')}>閉じる</button></div>
          </form>}
        </section>}
      <section className="admin-card reservation-list" aria-label="予約一覧"><div className="reservation-heading"><h2>予約一覧</h2><span>{reservations.length}件</span></div>
        {loading ? <p className="reservation-empty">読み込み中…</p> : reservations.length === 0 ? <p className="reservation-empty">条件に合う予約はありません。</p> :
          <div className="reservation-table-wrap"><table><thead><tr><th>予約番号</th><th>上映日時</th><th>予約者</th><th>座席</th><th>状態</th><th>金額</th><th /></tr></thead><tbody>
            {reservations.map((item) => <tr key={item.reservationNo}><td>{item.reservationNo}</td><td>{dateTime(item.startAt)}</td><td>{item.customer.name}</td>
              <td className="reservation-table-seats">{item.seats.join(' / ') || '—'}</td><td><span className={`reservation-status reservation-status--${item.status}`}>{labels[item.status]}</span></td>
              <td>{yen(item.amount)}</td><td><button className="admin-link" type="button" onClick={() => chooseReservation(item)}>詳細</button></td></tr>)}</tbody></table></div>}
      </section>
    </>}
    {meta && tab === 'seats' && <><section className="admin-card reservation-controls"><label>スクリーン<select value={screenId} onChange={(event) => { setScreenId(event.target.value); setEditingSeat(null); setSeatCode('') }}>
      {meta.screens.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label><p>{masterSeats.length}席 · 有効 {masterSeats.filter((seat) => seat.active).length}席</p></section>
      <div className="reservation-grid"><section className="admin-card reservation-map"><div className="reservation-heading"><h2>座席一覧</h2><span>座席を選ぶと編集できます</span></div>
        <div className="reservation-master-grid">{masterSeats.map((seat) => <button key={seat.id} type="button"
          className={`reservation-seat${!seat.active ? ' is-inactive' : ''}${editingSeat?.id === seat.id ? ' is-selected' : ''}`}
          onClick={() => { setEditingSeat(seat); setSeatCode(seat.code); setSeatActive(seat.active) }}>{seat.code}</button>)}</div></section>
        <section className="admin-card reservation-editor"><div className="reservation-heading"><h2>{editingSeat ? `座席 ${editingSeat.code} を編集` : '座席を追加'}</h2></div>
          <form className="reservation-form" onSubmit={saveSeat}><label>座席コード<input required pattern="[A-Za-z][1-9][0-9]?" maxLength={3} placeholder="A1" value={seatCode} onChange={(event) => setSeatCode(event.target.value)} /></label>
            <label className="reservation-checkbox"><input type="checkbox" checked={seatActive} onChange={(event) => setSeatActive(event.target.checked)} /> 販売可能</label>
            <div className="reservation-actions"><button type="submit" className="admin-btn admin-btn--primary" disabled={busy}>{editingSeat ? '変更を保存' : '座席を追加'}</button>
              {editingSeat && <button type="button" className="admin-btn admin-btn--secondary" onClick={() => { setEditingSeat(null); setSeatCode(''); setSeatActive(true) }}>新規追加へ</button>}</div>
            {editingSeat && <button type="button" className="admin-btn admin-btn--danger" disabled={busy} onClick={removeSeat}>座席を削除</button>}
            <p className="reservation-note">予約履歴に残る座席はコード変更・削除ができません。今後の上映回で予約中の座席は販売停止できません。販売可否はスクリーン全体に適用されます。</p>
          </form></section></div></>}
  </AdminLayout>
}
