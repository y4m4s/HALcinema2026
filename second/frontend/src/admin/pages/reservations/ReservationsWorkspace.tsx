import { useEffect, useRef, useState, type FormEvent } from 'react'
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

export function ReservationsWorkspace() {
  const [tab, setTab] = useState<'reservations' | 'seats'>('reservations')
  const [meta, setMeta] = useState<ReservationMeta | null>(null)
  const [scheduleId, setScheduleId] = useState(0)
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
  const requiredSeats = meta?.ticketTypes.reduce((sum, item) => sum + (tickets[item.code] || 0) * item.requiredSeats, 0) || 0

  useEffect(() => {
    let active = true
    getReservationMeta().then((data) => {
      if (!active) return
      setMeta(data)
      setScheduleId(data.schedules[0]?.id || 0)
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

  const rows = scheduleSeats.reduce<Record<string, AdminSeat[]>>((grouped, seat) => {
    const row = seat.code.match(/^[A-Z]+/)?.[0] || 'その他'; (grouped[row] ||= []).push(seat); return grouped
  }, {})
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
      <section className="admin-card reservation-controls" aria-label="予約の絞り込み">
        <label>上映回<select value={scheduleId} onChange={(event) => { setScheduleId(Number(event.target.value)); setSelectedNo(''); setSelected(null); setMode('view') }}>
          <option value={0}>すべての上映回</option>
          {meta.schedules.map((item) => <option key={item.id} value={item.id}>{dateTime(item.startAt)} · {item.movieTitle} · {item.screenName}</option>)}
        </select></label>
        <label>状態<select value={status} onChange={(event) => setStatus(event.target.value)}><option value="">すべて</option>
          {(Object.keys(labels) as ReservationStatus[]).map((key) => <option key={key} value={key}>{labels[key]}</option>)}
        </select></label>
        <form onSubmit={(event) => { event.preventDefault(); setSearch(query.trim()) }}><label htmlFor="reservation-search">予約番号・氏名・メール</label>
          <div className="reservation-search"><input id="reservation-search" value={query} maxLength={100} onChange={(event) => setQuery(event.target.value)} />
            <button type="submit" className="admin-btn admin-btn--secondary">検索</button></div></form>
      </section>
      <div className="reservation-grid">
        <section className="admin-card reservation-map" aria-label="座席図">
          <div className="reservation-heading"><div><h2>座席図</h2><p>{schedule ? `${dateTime(schedule.startAt)} · ${schedule.movieTitle} · ${schedule.screenName}` : '上映回を選択してください'}</p></div>
            <button className="admin-btn admin-btn--secondary admin-btn--sm" type="button" onClick={refresh}>更新</button></div>
          {schedule && <><p className="reservation-counts">有効 {activeCount}席 / 予約中 {reservedCount}席 / 空席 {Math.max(0, activeCount - reservedCount)}席</p>
            <div className="reservation-screen">SCREEN</div>
            <div className="reservation-seatmap">{Object.entries(rows).map(([row, seats]) => <div className="reservation-seatrow" key={row}>
              <span>{row}</span><div>{seats.map((seat) => <button type="button" key={seat.id} title={`${seat.code}${seat.reservationNo ? ` · ${seat.reservationNo}` : ''}`}
                className={`reservation-seat${!seat.active ? ' is-inactive' : seat.reservationNo ? ' is-reserved' : ''}${mode !== 'view' && seatCodes.includes(seat.code) ? ' is-selected' : ''}`}
                disabled={mode !== 'view' && (!seat.active || Boolean(seat.reservationNo && seat.reservationNo !== selectedNo))}
                onClick={() => toggleSeat(seat)}>{seat.code}</button>)}</div><span>{row}</span>
            </div>)}</div><p className="reservation-note">空席 / 予約中 / 停止中。編集時は座席をクリックして選択します。</p></>}
        </section>
        <section className="admin-card reservation-editor" aria-label="予約詳細と編集">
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
        </section>
      </div>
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
