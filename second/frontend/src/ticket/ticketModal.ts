import './ticket-modal.css'
import { checkTicketVersion, downloadTicketPdf, formatIssuedAt, formatTicketDate, ticketLinesLabel, ticketQRDataURL, type TicketData } from './ticketPdf'

// お客様側のチケット表示ダイアログ（QRコード表示・PDF発券）。
// 会員の購入履歴と、非会員の予約照会の両方から使う。

function escapeHtml(value: unknown) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char] as string)
}

export function closeTicketDialogs() {
  document.querySelectorAll<HTMLDialogElement>('dialog.ticket-dialog').forEach((dialog) => dialog.close())
}

// shouldOpen はQR画像の生成後に呼ぶ。その間にログアウトや画面切替があれば開かない。
export async function openTicketDialog(ticket: TicketData, shouldOpen: () => boolean, refresh: () => Promise<TicketData>) {
  if (!ticket.seats.length) throw new Error('座席情報がありません。')
  const codes = await Promise.all(ticket.seats.map(async seat => {
    if (ticket.admitted?.[seat]) return `<p>${escapeHtml(seat)} ／ 入場済み</p>`
    const payload = ticket.seatQR?.[seat]
    if (!payload) throw new Error('有効な発券がありません。')
    const qr = await ticketQRDataURL(payload, 560)
    return `<figure class="ticket-dialog__qr">
      <img src="${qr}" alt="${escapeHtml(seat)} 入場用QRコード" width="240" height="240">
      <figcaption>${escapeHtml(seat)} ／ ${escapeHtml(ticket.seatTypes[seat])} ／ ${escapeHtml(ticket.seatIssues[seat])}<br>${escapeHtml(formatIssuedAt(ticket.seatIssuedAt[seat]))}</figcaption>
    </figure>`
  }))
  if (!shouldOpen()) return null

  const dialog = document.createElement('dialog')
  dialog.className = 'ticket-dialog'
  dialog.setAttribute('aria-labelledby', 'ticket-dialog-title')
  dialog.innerHTML = `
    <div class="ticket-dialog__head">
      <div>
        <span class="ticket-dialog__eyebrow">E-TICKET</span>
        <h2 id="ticket-dialog-title">${escapeHtml(ticket.movieTitle)}</h2>
      </div>
      <button type="button" class="ticket-dialog__close" data-ticket-close aria-label="閉じる">×</button>
    </div>
    <div class="ticket-dialog__body">
      <div>${codes.join('')}</div>
      <dl class="ticket-dialog__info">
        <div><dt>上映日時</dt><dd>${escapeHtml(formatTicketDate(ticket.date))} ${escapeHtml(ticket.start)}–${escapeHtml(ticket.end)}</dd></div>
        <div><dt>スクリーン</dt><dd>${escapeHtml(ticket.screen)}</dd></div>
        <div><dt>座席</dt><dd class="ticket-dialog__seats">${escapeHtml(ticket.seats.join(' / ') || '-')}</dd></div>
        <div><dt>券種</dt><dd>${escapeHtml(ticketLinesLabel(ticket.tickets))}</dd></div>
        <div><dt>予約番号</dt><dd class="ticket-dialog__mono">${escapeHtml(ticket.reservationNo)}</dd></div>
      </dl>
    </div>
    <p class="ticket-dialog__error" data-ticket-error role="alert" hidden></p>
    <div class="ticket-dialog__actions">
      <button type="button" class="ticket-dialog__btn ticket-dialog__btn--ghost" data-ticket-close>閉じる</button>
      <button type="button" class="ticket-dialog__btn" data-ticket-pdf>PDFで発券する</button>
    </div>
  `
  document.body.appendChild(dialog)

  const close = () => dialog.close()
  dialog.addEventListener('close', () => dialog.remove())
  dialog.addEventListener('click', (event) => {
    const target = event.target as HTMLElement
    if (target === dialog || target.closest('[data-ticket-close]')) close()
  })
  const pdfButton = dialog.querySelector<HTMLButtonElement>('[data-ticket-pdf]')
  const error = dialog.querySelector<HTMLElement>('[data-ticket-error]')
  pdfButton?.addEventListener('click', async () => {
    if (!pdfButton || pdfButton.disabled) return
    pdfButton.disabled = true
    pdfButton.textContent = 'PDFを作成しています…'
    if (error) error.hidden = true
    try {
      const latest = await refresh()
      if (!shouldOpen() || !dialog.open) return
      checkTicketVersion(ticket, latest)
      await downloadTicketPdf(latest, () => shouldOpen() && dialog.open)
    } catch (cause) {
      if (error) {
        error.textContent = cause instanceof Error ? cause.message : 'PDFの作成に失敗しました。'
        error.hidden = false
      }
    } finally {
      pdfButton.disabled = false
      pdfButton.textContent = 'PDFで発券する'
    }
  })
  dialog.showModal()
  return dialog
}
