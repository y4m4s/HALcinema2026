/* eslint-disable */
// @ts-nocheck
import { escapeHtml, formatPaymentDue, formatYen } from '../components/booking/utils'
import { requestJSON, getAuthHeaders, readMemberSession, MEMBER_SESSION_CHANGE_EVENT } from './member-session'
import { closeTicketDialogs, openTicketDialog } from '../ticket/ticketModal'
import { downloadTicketPdf, ticketNotice } from '../ticket/ticketPdf'

export function runReservation() {
  const form = document.getElementById('reservation-lookup-form')
  const resultRoot = document.getElementById('reservation-result')
  if (!form || !resultRoot) return
  const shell = form.closest('.reservation-shell')
  // 画面離脱後に結果を描画しないよう、取得中のリクエストを打ち切る。
  let disposed = false
  const lookupAbort = new AbortController()
  // 照会結果ごとの世代。戻る操作や新しい照会で増やし、前の結果のチケット応答を捨てる。
  let resultGeneration = 0

  const memberBack = shell.querySelector('[data-member-list]')
  const loginHelp = shell.querySelector('[data-member-login]')
  let token = readMemberSession()?.token

  function resetView(showResult) {
    resultGeneration += 1
    closeTicketDialogs()
    resultRoot.innerHTML = ''
    shell.classList.toggle('has-result', showResult)
    memberBack.hidden = !token
    loginHelp.hidden = Boolean(token)
    setLoading(false)
    return resultGeneration
  }

  function syncSession() {
    const next = readMemberSession()?.token
    if (token === next) return
    token = next
    form.reset()
    if (token) void showMemberReservations('', true)
    else resetView(false)
  }

  async function showMemberReservations(no = '', openSingle = false) {
    if (!token) return
    const generation = resetView(true)
    const current = () => !disposed && generation === resultGeneration && token === readMemberSession()?.token
    resultRoot.innerHTML = '<p class="reservation-message" role="status">予約情報を読み込んでいます…</p>'
    try {
      const path = no ? '/api/members/reservations/' + encodeURIComponent(no) : '/api/members/reservations?period=all'
      const data = await requestJSON(path, { headers: getAuthHeaders(token), signal: lookupAbort.signal, cache: 'no-store' })
      if (!current()) return
      if (no) {
        renderReservation(data, true)
        bindTicketActions({ reservationId: no }, token)
        resultRoot.querySelector('[data-reservation-back]').onclick = () => showMemberReservations()
      } else {
        const items = data.reservations
        if (openSingle && items.length === 1) return showMemberReservations(items[0].reservationId)
        resultRoot.innerHTML = `
          <section class="reservation-detail-panel">
            <div class="booking-panel-head"><span>MY RESERVATIONS</span><h2>ご予約一覧</h2></div>
            <p class="reservation-help">${items.length ? '最近の予約を最大50件表示しています。予約を選ぶと詳細を確認できます。' : 'この会員アカウントでの予約はありません。'}</p>
            <div class="reservation-list">
              ${items.map(item => `
                <article class="reservation-list-entry">
                <button type="button" class="reservation-list-item">
                  <span>${escapeHtml(dateLabel(item.date))} ${escapeHtml(item.start)}〜${escapeHtml(item.end)}</span>
                  <strong>${escapeHtml(item.movieTitle)}</strong>
                  <span>${escapeHtml(item.screen)} ${escapeHtml(item.seats || '—')}</span>
                  <span>${escapeHtml(item.reservationId)} ／ ${escapeHtml(statusLabel(item.status))}</span>
                  <b>詳細を見る ›</b>
                </button>
                ${ticketActions(item)}
                </article>`).join('')}
            </div>
            <button class="btn-ghost" type="button" data-guest>ゲスト購入分を確認する</button>
          </section>`
        resultRoot.querySelectorAll('.reservation-list-entry').forEach((entry, i) => {
          const { reservationId } = items[i]
          entry.querySelector('.reservation-list-item').onclick = () => showMemberReservations(reservationId)
          bindTicketActions({ reservationId }, token, entry)
        })
        resultRoot.querySelector('[data-guest]').onclick = () => resetView(false)
      }
    } catch (error) {
      if (!current()) return
      renderError(error instanceof Error ? error.message : '予約情報を取得できませんでした。')
      resultRoot.insertAdjacentHTML('beforeend', '<button class="btn-ghost" type="button" data-retry>一覧を再読み込み</button><button class="btn-ghost" type="button" data-guest>ゲスト購入分を確認する</button>')
      resultRoot.querySelector('[data-retry]').onclick = () => showMemberReservations()
      resultRoot.querySelector('[data-guest]').onclick = () => resetView(false)
    }
  }

  window.addEventListener(MEMBER_SESSION_CHANGE_EVENT, syncSession, { signal: lookupAbort.signal })
  memberBack.addEventListener('click', () => showMemberReservations(), { signal: lookupAbort.signal })
  if (token) void showMemberReservations('', true)

  form.addEventListener('input', function (event) {
    const target = event.target instanceof HTMLInputElement ? event.target : null
    if (!target) return
    if (target.name === 'reservationId') {
      let v = target.value.toUpperCase().replace(/[^R0-9]/g, '')
      const rCount = (v.match(/R/g) || []).length
      if (rCount > 1) v = 'R' + v.replace(/R/g, '')
      if (v.length > 0 && !v.startsWith('R')) v = 'R' + v.replace(/R/g, '')
      target.value = v.slice(0, 11)
    }
    if (target.name === 'email') {
      target.value = target.value.trim().slice(0, 254)
    }
    if (target.name === 'tel') {
      target.value = normalizeTel(target.value)
    }
  })

  form.addEventListener('submit', async function (event) {
    event.preventDefault()
    const data = new FormData(form)
    const reservationId = String(data.get('reservationId') || '').trim().toUpperCase()
    const email = String(data.get('email') || '').trim()
    const tel = String(data.get('tel') || '').trim()

    if (!reservationId || !email || !tel) {
      renderError('予約番号、メールアドレス、電話番号を入力してください。')
      return
    }

    setLoading(true)
    const generation = ++resultGeneration
    closeTicketDialogs()
    resultRoot.innerHTML = ''


    try {
      const result = await requestJSON('/api/reservations/lookup', {
        method: 'POST',
        body: JSON.stringify({ reservationId, email, tel }),
        signal: lookupAbort.signal,
      })
      if (disposed || generation !== resultGeneration) return
      renderReservation(result)
      bindTicketActions({ reservationId, email, tel })
      resultRoot.querySelector('[data-reservation-back]')?.addEventListener('click', () => {
        resultGeneration += 1
        closeTicketDialogs()
        resultRoot.innerHTML = ''
        shell?.classList.remove('has-result')
      })
      shell?.classList.add('has-result')

    } catch (error) {
      if (disposed || generation !== resultGeneration) return
      renderError(error instanceof Error ? error.message : '予約情報の確認に失敗しました。')
      shell?.classList.remove('has-result')
    } finally {
      if (!disposed && generation === resultGeneration) setLoading(false)
    }
  })

  function renderReservation(reservation, member = false) {
    const seats = Array.isArray(reservation.seats) ? reservation.seats : []
    const tickets = Array.isArray(reservation.tickets) ? reservation.tickets : []
    const surcharge = reservation.surcharge || {}
    const payment = reservation.payment || {}
    const customer = reservation.customer || {}
    const paymentDue = formatPaymentDue(payment.dueAt)

    resultRoot.innerHTML = `
      <section class="reservation-detail-panel">
        <div class="reservation-detail-head">
          <div>
            <span>RESERVATION</span>
            <h2>${escapeHtml(reservation.movieTitle || '-')}</h2>
          </div>
          <div class="reservation-detail-actions">
            <button type="button" class="reservation-back btn-ghost" data-reservation-back>${member ? '予約一覧に戻る' : '別の予約を確認する'}</button>
            <strong>${escapeHtml(statusLabel(reservation.status))}</strong>
          </div>
          </div>
        ${renderPaymentNotice(reservation.status, paymentDue)}
        <div class="review-grid reservation-review-grid">
          ${reviewItem('予約番号', reservation.reservationId)}
          ${reviewItem('上映日時', `${dateLabel(reservation.date)} ${reservation.start || ''} - ${reservation.end || ''}`)}
          ${reviewItem('スクリーン', reservation.screen)}
          ${reviewItem('座席', seats.length ? seats.join(' / ') : '-')}
          ${reviewItem('購入者', customer.name)}
          ${reviewItem('メール', customer.email)}
          ${reviewItem('電話番号', customer.tel)}
          ${reviewItem('支払方法', payment.method)}
          ${reviewItem('支払状況', paymentStatusLabel(payment.status))}
          ${paymentDue && (reservation.status === 'pending' || reservation.status === 'expired') ? reviewItem('支払期限', paymentDue) : ''}
        </div>
        <div class="review-tickets reservation-ticket-lines">
          ${tickets.map((ticket) => `
            <div>
              <span>${escapeHtml(ticket.name)} x ${escapeHtml(ticket.count || 1)}</span>
              <strong>${formatYen(ticket.price)}</strong>
            </div>
          `).join('')}
          ${surcharge.amount ? `
            <div>
              <span>3D追加料金 x ${escapeHtml(surcharge.units)}</span>
              <strong>${formatYen(surcharge.amount)}</strong>
            </div>
          ` : ''}
          <div>
            <span>割引</span>
            <strong>-${formatYen(reservation.discount)}</strong>
          </div>
          <div class="grand">
            <span>お支払い合計</span>
            <strong>${formatYen(payment.amount)}</strong>
          </div>
        </div>
        ${ticketActions(reservation)}
      </section>
    `
  }

  function ticketActions(item) {
    const { status } = item
    const notice = ticketNotice(item)
    if (notice) return `<p class="reservation-help">${escapeHtml(notice)}</p>`
    if (status !== 'confirmed' && status !== 'used') return ''
    return `
      <div class="member-history-ticket reservation-ticket-actions">
        <button type="button" data-ticket-action="qr">QRコードを表示</button>
        ${status === 'confirmed' ? '<button type="button" data-ticket-action="pdf">チケットをPDFで発券</button>' : ''}
        <p class="member-history-ticket__error" data-ticket-error role="alert" hidden></p>
      </div>
    `
  }

  // 発券はボタン操作時のみ。処理中は別の予約との二重操作も防ぐ。
  function bindTicketActions(identity, memberToken = '', root = resultRoot) {
    const buttons = Array.from(root.querySelectorAll('[data-ticket-action]'))
    const error = root.querySelector('[data-ticket-error]')
    const generation = resultGeneration
    const isCurrent = () => !disposed && generation === resultGeneration
    buttons.forEach((button) => button.addEventListener('click', async () => {
      const actions = resultRoot.querySelectorAll('[data-ticket-action]')
      actions.forEach((b) => { b.disabled = true })
      if (error) error.hidden = true
      try {
        const path = memberToken ? '/api/members/reservations/' + encodeURIComponent(identity.reservationId) + '/ticket' : '/api/reservations/ticket'
        const refresh = () => requestJSON(path, {
          method: 'POST',
          ...(memberToken ? { headers: getAuthHeaders(memberToken) } : { body: JSON.stringify(identity) }),
          signal: lookupAbort.signal,
        })
        const ticket = await refresh()
        if (!isCurrent()) return
        if (button.dataset.ticketAction === 'pdf') await downloadTicketPdf(ticket, isCurrent)
        else await openTicketDialog(ticket, isCurrent, refresh)
      } catch (cause) {
        if (!isCurrent()) return
        if (error) {
          error.textContent = cause instanceof Error ? cause.message : 'チケットを発券できませんでした。'
          error.hidden = false
        }
      } finally {
        actions.forEach((b) => { b.disabled = false })
      }
    }))
  }

  function renderError(message) {
    resultRoot.innerHTML = `
      <div class="reservation-message error">
        <strong>確認できませんでした</strong>
        <span>${escapeHtml(message)}</span>
      </div>
    `
  }

  function setLoading(loading) {
    const button = form.querySelector('button[type="submit"]')
    if (!button) return
    button.disabled = loading
    button.textContent = loading ? '確認中...' : '予約を確認する'
  }

  return function cleanupReservation() {
    disposed = true
    lookupAbort.abort()
    closeTicketDialogs()
  }
}

function reviewItem(label, value) {
  return `
    <div>
      <span>${escapeHtml(label)}</span>
      <strong>${escapeHtml(value || '-')}</strong>
    </div>
  `
}

function renderPaymentNotice(status, paymentDue) {
  if (status === 'pending') {
    return `
      <div class="reservation-payment-notice" role="status">
        <strong>お支払いが必要です${paymentDue ? `（期限：${escapeHtml(paymentDue)}）` : ''}</strong>
        <span>支払期限を過ぎると予約は自動で取り消され、座席は確保されません。</span>
      </div>
    `
  }
  if (status === 'expired') {
    return `
      <div class="reservation-payment-notice is-expired" role="status">
        <strong>支払期限を過ぎたため、予約は取り消されました</strong>
        <span>座席は確保されていません。ご覧になる場合は、もう一度ご予約ください。</span>
      </div>
    `
  }
  return ''
}

function statusLabel(status) {
  const labels = {
    pending: '支払待ち',
    confirmed: '予約確定',
    cancelled: 'キャンセル済み',
    used: '入場済み',
    expired: '期限切れ',
  }
  return labels[status] || status || '-'
}

function paymentStatusLabel(status) {
  const labels = {
    unpaid: '未払い',
    paid: '支払済み',
    failed: '失敗',
    refunded: '返金済み',
    cancelled: '取消済み',
  }
  return labels[status] || status || '-'
}

function dateLabel(value) {
  if (!value) return ''
  return String(value).replace(/-/g, '/')
}

function normalizeTel(value) {
  return String(value || '')
    .replace(/\D/g, '')
    .slice(0, 15)
}
