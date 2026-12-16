/* eslint-disable */
// @ts-nocheck

export function renderStepNav({ isFirstStep, canProceed, nextLabel }) {
  return `
    <div class="booking-nav-row">
      <button class="btn-ghost" type="button" data-action="prev" ${isFirstStep ? 'disabled' : ''}>戻る</button>
      <button class="btn-primary" type="button" data-action="next" ${!canProceed ? 'disabled' : ''}>${escapeHtml(nextLabel)}</button>
    </div>
  `
}

export function renderInput({ field, label, placeholder, state, type = 'text' }) {
  return `
    <label>
      <span>${escapeHtml(label)}</span>
      <input type="${escapeAttr(type)}" value="${escapeAttr(state.customer[field])}" data-customer-field="${escapeAttr(field)}" placeholder="${escapeAttr(placeholder)}">
    </label>
  `
}

export function renderReviewItem(label, value) {
  return `
    <div>
      <span>${escapeHtml(label)}</span>
      <strong>${escapeHtml(value || '-')}</strong>
    </div>
  `
}

export function formatYen(value) {
  return `${Number(value || 0).toLocaleString('ja-JP')}円`
}

// 支払期限（UTC の RFC3339）を日本時間で表示する。
export function formatPaymentDue(value) {
  const date = new Date(value)
  if (!value || Number.isNaN(date.getTime())) return ''
  return date.toLocaleString('ja-JP', {
    timeZone: 'Asia/Tokyo', month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  })
}

export function formatCardNumber(digits) {
  return String(digits || '').replace(/(.{4})(?=.)/g, '$1 ')
}

export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;')
}

export function escapeAttr(value) {
  return escapeHtml(value)
}
