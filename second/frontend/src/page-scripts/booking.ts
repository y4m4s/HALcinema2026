/* eslint-disable */
// @ts-nocheck
import { AccountStep } from '../components/booking/AccountStep'
import { BookingContext } from '../components/booking/BookingContext'
import { BookingStepper } from '../components/booking/BookingStepper'
import { CompleteStep } from '../components/booking/CompleteStep'
import { CustomerStep } from '../components/booking/CustomerStep'
import { PaymentStep, renderPaymentTotals } from '../components/booking/PaymentStep'
import { ReviewStep } from '../components/booking/ReviewStep'
import { SeatStep } from '../components/booking/SeatStep'
import { TermsStep } from '../components/booking/TermsStep'
import { TicketsStep } from '../components/booking/TicketsStep'
import { escapeAttr, escapeHtml, formatCardNumber, formatYen } from '../components/booking/utils'
import { SERVICE_DAY_PRICE, THREE_D_EXTRA_FEE, TICKET_TYPES } from '../data/pricing'
import { rowLabel, seatLayoutForCapacity } from '../data/seatLayout'

import { MOVIES, SCREENS, DATES, TODAY_DATE, formatDateLabel, getMovieStatus, isCurseServiceDay, isMoviePlayingOn } from './catalog'
import {
  getAuthHeaders,
  getRequestErrorMessage,
  readMemberSession,
  removeMemberSession,
  requestJSON,
  requestMemberJSON,
  writeMemberSession,
} from './member-session'

const FLOW_STEPS = [
  { id: 'tickets', label: '券種選択', en: 'TICKET' },
  { id: 'seat', label: '座席選択', en: 'SEAT' },
  { id: 'terms', label: '購入確認・同意', en: 'TERMS' },
  { id: 'account', label: '購入方法', en: 'ACCOUNT' },
  { id: 'customer', label: 'お客様情報', en: 'GUEST' },
  { id: 'payment', label: '支払方法', en: 'PAYMENT' },
  { id: 'review', label: '購入確認', en: 'REVIEW' },
  { id: 'complete', label: '購入完了', en: 'DONE' },
]

const MAX_SEATS_PER_ORDER = 6
const CARD_EXPIRY_MAX_YEARS = 20
const CARD_NUMBER_LENGTH = 16
const CARD_CVC_LENGTH = 3
const CARD_BRANDS = [
  { label: 'VISA', pattern: /^4/ },
  // Mastercard は 51〜55 と 2221〜2720、JCB は 3528〜3589 の範囲。
  { label: 'Mastercard', pattern: /^(5[1-5]|22(?:2[1-9]|[3-9]\d)|2[3-6]\d{2}|27(?:[01]\d|20))/ },
  { label: 'JCB', pattern: /^35(?:2[89]|[3-7]\d|8\d)/ },
]
const STEP_TRANSITION_OUT_MS = 220
const STEP_TRANSITION_GAP_MS = 60
const STEP_TRANSITION_IN_MS = 460
const INPUT_LIMITS = {
  name: 40,
  nameKana: 60,
  email: 254,
  tel: 15,
  coupon: 20,
  loginIdentifier: 254,
  password: 128,
  cardNumber: 16,
  cardCvc: 3,
  cardHolder: 40,
}

const PAYMENT_METHODS = [
  { id: 'credit', label: 'クレジットカード', note: 'カード情報を入力してください。' },
  { id: 'qr', label: 'QR決済', note: '利用する決済サービスを選択してください。' },
  { id: 'konbini', label: 'コンビニ払い', note: '支払うコンビニを選択してください。' },
]

const QR_PROVIDERS = [
  { id: 'paypay', label: 'PayPay' },
  { id: 'dbarai', label: 'd払い' },
  { id: 'aupay', label: 'au PAY' },
  { id: 'rakutenpay', label: '楽天ペイ' },
]

const KONBINI_STORES = [
  { id: 'seven', label: 'セブン-イレブン' },
  { id: 'lawson', label: 'ローソン' },
  { id: 'familymart', label: 'ファミリーマート' },
  { id: 'ministop', label: 'ミニストップ' },
]

export function runBooking() {
  const previousScrollRestoration = 'scrollRestoration' in history ? history.scrollRestoration : null
  const initialScrollBehavior = document.documentElement.style.scrollBehavior
  if ('scrollRestoration' in history) history.scrollRestoration = 'manual'

  const stepRoot = document.getElementById('booking-step-root')
  const stepperRoot = document.getElementById('booking-stepper')
  const contextRoot = document.getElementById('booking-context')

  if (!stepRoot || !stepperRoot || !contextRoot) {
    if (previousScrollRestoration) history.scrollRestoration = previousScrollRestoration
    return
  }

  let disposed = false
  const timeoutIds = new Set()
  const animationFrameIds = new Set()

  function scheduleTimeout(callback, delay) {
    const timeoutId = window.setTimeout(() => {
      timeoutIds.delete(timeoutId)
      if (!disposed) callback()
    }, delay)
    timeoutIds.add(timeoutId)
    return timeoutId
  }

  function scheduleAnimationFrame(callback) {
    const frameId = window.requestAnimationFrame(() => {
      animationFrameIds.delete(frameId)
      if (!disposed) callback()
    })
    animationFrameIds.add(frameId)
    return frameId
  }

  const params = new URLSearchParams(location.search)
  const movie = resolveMovie(params)
  const initialDate = params.get('date') || getDefaultDate(movie)
  const initialSlot = resolveInitialSlot(movie, params, initialDate)
  if (!movie || !initialSlot) {
    location.replace('/schedule')
    return
  }
  const initialStep = getStepIndex(params.get('step'))
  const savedMemberSession = readMemberSession()

  const state = {
    currentStep: initialStep,
    maxStep: initialStep,
    movie,
    date: initialDate,
    dateLabel: formatDateLabel(initialDate),
    screen: initialSlot ? initialSlot.screen : null,
    slot: initialSlot ? initialSlot.slot : null,
    selectedSeats: [],
    agreed: false,
    account: savedMemberSession?.member ? 'member' : 'guest',
    member: savedMemberSession?.member || null,
    memberToken: savedMemberSession?.token || '',
    login: createLoginState(),
    join: createJoinState(),
    customer: createCustomerState(savedMemberSession?.member),
    mailMagazine: Boolean(savedMemberSession?.member?.mailMagazine),
    tickets: createEmptyTickets(),
    couponInput: '',
    couponCode: '',
    coupon: null,
    couponError: '',
    couponApplying: false,
    payment: 'credit',
    paymentDetails: createPaymentDetailsState(),
    paymentErrors: {},
    confirmationNo: '',
    unpaidReservation: null,
    confirmationCopied: false,
    confirmationCopyTimer: 0,
    dbReservedSeats: [],
    dbActiveSeats: null,
    availabilityKey: '',
    availabilityLoading: false,
    submittingReservation: false,
    reservationError: '',
    reservationIdempotencyKey: '',
    reservationRequestSignature: '',
  }
  let renderedStep = null
  let isStepTransitioning = false

  stepRoot.addEventListener('click', onClick)
  stepRoot.addEventListener('input', onInput)
  stepRoot.addEventListener('change', onChange)
  stepRoot.addEventListener('focusout', onFocusOut)
  stepperRoot.addEventListener('click', onStepperClick)

  const reachableStep = getReachableStep()
  if (state.currentStep > reachableStep) {
    state.currentStep = reachableStep
    state.maxStep = reachableStep
  }

  render()
  if (savedMemberSession?.token) {
    void refreshMemberSession()
  }

  function getReachableStep() {
    const lastSelectable = getStepIndex('review')
    let index = 0
    while (index < lastSelectable && canProceedFrom(index)) index += 1
    return index
  }

  function onClick(event) {
    if (isStepTransitioning) return
    const target = event.target instanceof Element ? event.target : null
    if (!target) return
    const disabled = target.closest('button:disabled')
    if (disabled) return

    const seat = target.closest('[data-seat-id]')
    if (seat) {
      toggleSeat(seat.dataset.seatId)
      return
    }

    const accountChoice = target.closest('[data-account-choice]')
    if (accountChoice) {
      state.account = accountChoice.dataset.accountChoice
      state.login.error = ''
      state.join.error = ''
      state.maxStep = state.currentStep
      render()
      return
    }

    const ticketIncrement = target.closest('[data-ticket-increment]')
    if (ticketIncrement) {
      adjustTicketCount(ticketIncrement.dataset.ticketIncrement, 1)
      return
    }

    const ticketDecrement = target.closest('[data-ticket-decrement]')
    if (ticketDecrement) {
      adjustTicketCount(ticketDecrement.dataset.ticketDecrement, -1)
      return
    }

    const ticketChoice = target.closest('[data-ticket-choice]')
    if (ticketChoice) {
      adjustTicketCount(ticketChoice.dataset.ticketChoice, 1)
      return
    }

    const paymentChoice = target.closest('[data-payment-choice]')
    if (paymentChoice) {
      state.payment = paymentChoice.dataset.paymentChoice
      if (state.payment !== 'credit') clearCardSecrets()
      state.paymentErrors = {}
      state.maxStep = state.currentStep
      render()
      return
    }

    const paymentOption = target.closest('[data-payment-option]')
    if (paymentOption) {
      const field = paymentOption.dataset.paymentOption
      const value = paymentOption.dataset.paymentOptionValue || ''
      state.paymentDetails[field] = state.paymentDetails[field] === value ? '' : value
      state.maxStep = state.currentStep
      render()
      return
    }

    const action = target.closest('[data-action]')?.dataset.action
    if (!action) return

    if (action === 'next') {
      goNext()
      return
    }

    if (action === 'login-member') {
      void loginMember()
      return
    }

    if (action === 'register-member') {
      void registerMember()
      return
    }

    if (action === 'logout-member') {
      void logoutMember()
      return
    }

    if (action === 'prev') {
      goPrev()
      return
    }

    if (action === 'apply-coupon') {
      void applyCoupon()
      return
    }

    if (action === 'remove-coupon') {
      state.couponCode = ''
      state.coupon = null
      state.couponError = ''
      render()
      return
    }

    if (action === 'edit-seats') {
      state.currentStep = getStepIndex('seat')
      render()
      return
    }

    if (action === 'complete') {
      if (!canProceed()) return
      void completeReservation()
      return
    }
    if (action === 'copy-reservation-no') {
      void copyConfirmationNo()
      return
    }
  }

  async function copyConfirmationNo() {
    if (!state.confirmationNo) return
    const copied = await writeClipboardText(state.confirmationNo)
    if (!copied) return

    state.confirmationCopied = true
    render()
    if (state.confirmationCopyTimer) window.clearTimeout(state.confirmationCopyTimer)
    state.confirmationCopyTimer = scheduleTimeout(() => {
      state.confirmationCopied = false
      state.confirmationCopyTimer = 0
      render()
    }, 1600)
  }

  async function writeClipboardText(text) {
    if (navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(text)
        return true
      } catch (error) {
        // Fall through to the textarea fallback below.
      }
    }

    let textarea = null
    try {
      textarea = document.createElement('textarea')
      textarea.value = text
      textarea.setAttribute('readonly', '')
      textarea.style.position = 'fixed'
      textarea.style.top = '0'
      textarea.style.left = '-9999px'
      document.body.appendChild(textarea)
      textarea.focus()
      textarea.select()
      const copied = document.execCommand('copy')
      return copied
    } catch (error) {
      return false
    } finally {
      textarea?.remove()
    }
  }

  function onInput(event) {
    if (isStepTransitioning) return
    const target = event.target instanceof Element ? event.target : null
    if (!target) return

    const field = target.closest('[data-customer-field]')
    if (field) {
      const fieldName = field.dataset.customerField
      const nextValue = normalizeCustomerInput(fieldName, field.value)
      if (field.value !== nextValue) field.value = nextValue
      state.customer[fieldName] = nextValue
      state.maxStep = state.currentStep
      syncCustomerDerivedValues()
      renderStepper()
      syncCurrentStepAction()
      syncCustomerErrors()
      return
    }

    const loginField = target.closest('[data-login-field]')
    if (loginField) {
      const fieldName = loginField.dataset.loginField
      const nextValue = normalizeLoginInput(fieldName, loginField.value)
      if (loginField.value !== nextValue) loginField.value = nextValue
      state.login[fieldName] = nextValue
      state.login.error = ''
      syncAccountActions()
      return
    }

    const registerField = target.closest('[data-register-field]')
    if (registerField && registerField.type !== 'checkbox') {
      const fieldName = registerField.dataset.registerField
      const nextValue = normalizeRegisterInput(fieldName, registerField.value)
      if (registerField.value !== nextValue) registerField.value = nextValue
      state.join[fieldName] = nextValue
      state.join.error = ''
      syncAccountActions()
      return
    }

    const paymentField = target.closest('[data-payment-field]')
    if (paymentField) {
      const fieldName = paymentField.dataset.paymentField
      const nextValue = normalizePaymentInput(fieldName, paymentField.value)
      const displayValue = fieldName === 'cardNumber' ? formatCardNumber(nextValue) : nextValue
      if (paymentField.value !== displayValue) paymentField.value = displayValue
      state.paymentDetails[fieldName] = nextValue
      state.paymentErrors[fieldName] = ''
      if (fieldName === 'cardNumber') {
        const brandLabel = stepRoot.querySelector('[data-payment-brand]')
        if (brandLabel) brandLabel.textContent = getCardBrand(nextValue)
      }
      state.maxStep = state.currentStep
      renderStepper()
      syncCurrentStepAction()
      syncPaymentErrors()
      return
    }

    const couponInput = target.closest('[data-coupon-input]')
    if (couponInput) {
      const nextValue = normalizeCouponInput(couponInput.value)
      if (couponInput.value !== nextValue) couponInput.value = nextValue
      state.couponInput = nextValue
      const hadCoupon = Boolean(state.couponCode)
      if (state.couponCode && state.couponCode !== nextValue) {
        state.couponCode = ''
        state.coupon = null
      }
      state.couponError = ''
      stepRoot.querySelector('.coupon-error')?.remove()
      if (hadCoupon && !state.couponCode) syncDiscardedCoupon()
    }
  }

  function onChange(event) {
    if (isStepTransitioning) return
    const target = event.target instanceof Element ? event.target : null
    if (!target) return

    const terms = target.closest('[data-terms-check]')
    if (terms) {
      state.agreed = Boolean(terms.checked)
      state.maxStep = state.currentStep
      render()
      return
    }

    const registerCheck = target.closest('[data-register-field]')
    if (registerCheck && registerCheck.type === 'checkbox') {
      state.join[registerCheck.dataset.registerField] = Boolean(registerCheck.checked)
      state.join.error = ''
      syncAccountActions()
      return
    }

    const mail = target.closest('[data-mail-magazine]')
    if (mail) {
      state.mailMagazine = Boolean(mail.checked)
    }
  }

  function onFocusOut(event) {
    const target = event.target instanceof Element ? event.target : null
    const paymentField = target?.closest('[data-payment-field]')
    if (!paymentField) return
    const fieldName = paymentField.dataset.paymentField
    state.paymentErrors[fieldName] = validatePaymentField(fieldName, state.paymentDetails[fieldName])
    syncPaymentErrors()
  }

  function onStepperClick(event) {
    if (isStepTransitioning) return
    const target = event.target instanceof Element ? event.target : null
    if (!target) return

    const button = target.closest('[data-step-index]')
    if (!button) return
    const nextIndex = Number(button.dataset.stepIndex)
    if (nextIndex > state.maxStep || nextIndex === getStepIndex('complete')) return
    state.currentStep = nextIndex
    render()
  }

  function goNext() {
    if (!canProceed()) return
    const nextStep = getNextStepIndex()
    state.currentStep = nextStep
    state.maxStep = Math.max(state.maxStep, nextStep)
    render()
  }

  function goPrev() {
    state.currentStep = getPreviousStepIndex()
    render()
  }

  function getNextStepIndex() {
    if (FLOW_STEPS[state.currentStep].id === 'account' && state.account === 'member') {
      if (!state.customer.tel.trim()) return getStepIndex('customer')
      return getStepIndex('payment')
    }
    return Math.min(state.currentStep + 1, FLOW_STEPS.length - 1)
  }

  function getPreviousStepIndex() {
    if (FLOW_STEPS[state.currentStep].id === 'payment' && state.account === 'member') {
      if (!state.member?.tel) return getStepIndex('customer')
      return getStepIndex('account')
    }
    return Math.max(0, state.currentStep - 1)
  }

  function render() {
    if (disposed) return
    const stepChanged = renderedStep !== state.currentStep
    const stepLabel = state.unpaidReservation && state.currentStep === getStepIndex('complete') ? 'お支払い待ち' : FLOW_STEPS[state.currentStep].label
    document.title = `${stepLabel} | 座席予約 | HAL シネマ`
    if (stepChanged && renderedStep !== null) {
      renderStepTransition()
      return
    }

    renderCurrentView()
    renderedStep = state.currentStep
    if (stepChanged) scrollToStepTop()
  }

  function renderStepTransition() {
    isStepTransitioning = true
    stepRoot.classList.remove('is-entering')
    stepRoot.classList.add('is-leaving')

    scheduleTimeout(() => {
      renderCurrentView()
      renderedStep = state.currentStep
      resetScrollTop()
      stepRoot.classList.remove('is-leaving')
      stepRoot.classList.add('is-entering')

      scheduleTimeout(() => {
        stepRoot.classList.remove('is-entering')
        isStepTransitioning = false
      }, STEP_TRANSITION_IN_MS)
    }, STEP_TRANSITION_OUT_MS + STEP_TRANSITION_GAP_MS)
  }

  function renderCurrentView() {
    renderContext()
    renderStepper()
    renderStep()
    updateUrl()
    void refreshAvailability()
  }

  function renderContext() {
    contextRoot.innerHTML = BookingContext({
      state,
      screen: getScreen(),
    })
  }

  function renderStepper() {
    stepperRoot.innerHTML = BookingStepper({
      steps: FLOW_STEPS.map((step, index) => ({ ...step, index })),
      currentStep: state.currentStep,
      maxStep: state.maxStep,
    })
    if (renderedStep === state.currentStep) return
    const activeStep = stepperRoot.querySelector('.booking-step.active')
    if (!activeStep) return
    const offset = activeStep.getBoundingClientRect().left - stepperRoot.getBoundingClientRect().left
    stepperRoot.scrollLeft += offset - (stepperRoot.clientWidth - activeStep.offsetWidth) / 2
  }

  function renderStep() {
    const id = FLOW_STEPS[state.currentStep].id
    const shared = {
      state,
      stepNo: String(state.currentStep + 1).padStart(2, '0'),
      canProceed: canProceed(),
      isFirstStep: state.currentStep === 0,
    }

    if (id === 'seat') {
      const seatScrollLeft = stepRoot.querySelector('.seat-map')?.scrollLeft ?? 0
      stepRoot.innerHTML = SeatStep({
        ...shared,
        screens: SCREENS,
        selectedUnits: state.selectedSeats.length,
        ticketUnits: getTicketSeatUnits(),
        seatMapHtml: renderSeatMap(),
      })
      if (seatScrollLeft > 0) {
        const seatMap = stepRoot.querySelector('.seat-map')
        if (seatMap) seatMap.scrollLeft = seatScrollLeft
      }
      return
    }

    if (id === 'terms') {
      stepRoot.innerHTML = TermsStep({
        ...shared,
        totals: getTotals(),
      })
    }
    if (id === 'account') {
      stepRoot.innerHTML = AccountStep({
        ...shared,
        canLogin: isLoginValid(),
      })
    }
    if (id === 'customer') stepRoot.innerHTML = CustomerStep({ ...shared, errors: getCustomerErrors() })
    if (id === 'tickets') {
      stepRoot.innerHTML = TicketsStep({
        ...shared,
        ticketTypes: getPricedTicketTypes(),
        totals: getTotals(),
        pricingNotices: getPricingNotices(),
        maxSeatsPerOrder: MAX_SEATS_PER_ORDER,
      })
    }
    if (id === 'payment') {
      stepRoot.innerHTML = PaymentStep({
        ...shared,
        paymentMethods: PAYMENT_METHODS,
        qrProviders: QR_PROVIDERS,
        konbiniStores: KONBINI_STORES,
        cardBrand: getCardBrand(state.paymentDetails.cardNumber),
        errors: getPaymentErrors(),
        totals: getTotals(),
        coupon: getAppliedCoupon(),
      })
    }
    if (id === 'review') {
      stepRoot.innerHTML = ReviewStep({
        stepNo: shared.stepNo,
        state,
        ticketTypes: getPricedTicketTypes(),
        totals: getTotals(),
        payment: getPayment(),
        paymentSummary: getPaymentSummary(),
        customerName: getCustomerName(),
        phoneNumber: getPhoneNumber(),
      })
    }
    if (id === 'complete') {
      if (!state.confirmationNo) state.confirmationNo = createConfirmationNo()
      stepRoot.innerHTML = CompleteStep({
        confirmationNo: state.confirmationNo,
        copied: state.confirmationCopied,
        unpaid: state.unpaidReservation,
      })
    }
  }

  function scrollToStepTop() {
    scheduleAnimationFrame(resetScrollTop)
  }

  function resetScrollTop() {
    const originalScrollBehavior = document.documentElement.style.scrollBehavior
    document.documentElement.style.scrollBehavior = 'auto'
    setScrollTopImmediate()
    scheduleAnimationFrame(() => {
      setScrollTopImmediate()
      scheduleTimeout(() => {
        setScrollTopImmediate()
        document.documentElement.style.scrollBehavior = originalScrollBehavior
      }, 80)
    })
  }

  function setScrollTopImmediate() {
    const scrollRoot = document.scrollingElement || document.documentElement
    scrollRoot.scrollTop = 0
    document.documentElement.scrollTop = 0
    document.body.scrollTop = 0
    window.scrollTo({ top: 0, left: 0, behavior: 'auto' })
  }

  function renderSeatMap() {
    const screen = getScreen()
    if (!screen) return '<div class="booking-empty">上映回を選択すると座席表が表示されます。</div>'
    const layout = getSeatLayout(screen)
    const unavailable = getUnavailableSeats()
    const aisleRowIndices = getRowAisleIndices(layout.rowBlocks)
    const gridTemplate = buildSeatGridTemplate(layout.colBlocks)
    return getSeatRows(layout).map((row, rowIndex) => {
      const blocks = splitSeatsIntoBlocks(row.seats, layout.colBlocks)
      const blockHtml = blocks.map(block => block.map(seatId => {
        const selected = state.selectedSeats.includes(seatId)
        const reserved = unavailable.has(seatId)
        const disabled = reserved
        return `
          <button class="seat-button${selected ? ' selected' : ''}${reserved ? ' unavailable' : ''}" type="button" data-seat-id="${escapeAttr(seatId)}" aria-pressed="${selected ? 'true' : 'false'}" ${disabled ? 'disabled' : ''}>
            ${escapeHtml(seatId)}
          </button>`
      }).join('')).join('<i class="seat-aisle" aria-hidden="true"></i>')
      const rowClass = aisleRowIndices.has(rowIndex) ? 'seat-row seat-row--aisle-after' : 'seat-row'
      return `
        <div class="${rowClass}" style="--seat-cols: ${layout.columns}; --seat-col-aisles: ${layout.colAisles};">
          <span class="seat-row-label">${escapeHtml(row.label)}</span>
          <div class="seat-row-grid" style="grid-template-columns: ${gridTemplate};">${blockHtml}</div>
          <span class="seat-row-label">${escapeHtml(row.label)}</span>
        </div>`
    }).join('')
  }

  function toggleSeat(seatId) {
    if (!seatId) return
    if (state.selectedSeats.includes(seatId)) {
      state.selectedSeats = state.selectedSeats.filter(seat => seat !== seatId)
      state.couponCode = ''
      state.coupon = null
      state.agreed = false
      state.maxStep = state.currentStep
      render()
      return
    }

    const ticketUnits = getTicketSeatUnits()
    const seatLimit = Math.min(ticketUnits, MAX_SEATS_PER_ORDER)
    if (seatLimit <= 0) return

    const nextSeats = state.selectedSeats.concat(seatId)
    while (nextSeats.length > seatLimit) nextSeats.shift()
    state.selectedSeats = nextSeats
    state.couponCode = ''
    state.coupon = null
    state.agreed = false
    state.maxStep = state.currentStep
    render()
  }

  function adjustTicketCount(ticketId, delta) {
    if (!ticketId || !(ticketId in state.tickets)) return
    const ticket = TICKET_TYPES.find(item => item.id === ticketId)
    if (!ticket || ticket.onlineAvailable === false) return
    const nextTickets = { ...state.tickets }
    const currentCount = Number(nextTickets[ticketId] || 0)
    const nextCount = Math.max(0, currentCount + delta)
    if (nextCount === currentCount) return

    nextTickets[ticketId] = nextCount
    const nextUnits = getTicketUnitsFromTickets(nextTickets)
    if (nextUnits > MAX_SEATS_PER_ORDER) return
    state.tickets = nextTickets
    if (state.selectedSeats.length > nextUnits) {
      state.selectedSeats = state.selectedSeats.slice(0, nextUnits)
    }
    if (nextUnits === 0) state.selectedSeats = []
    state.couponCode = ''
    state.coupon = null
    state.couponError = ''
    state.agreed = false
    state.maxStep = state.currentStep
    render()
  }

  function canProceed() {
    return canProceedFrom(state.currentStep)
  }

  function canProceedFrom(stepIndex) {
    const id = FLOW_STEPS[stepIndex].id
    if (id === 'tickets') return getTicketSeatUnits() > 0 && getTicketSeatUnits() <= MAX_SEATS_PER_ORDER
    if (id === 'seat') return Boolean(state.slot && state.screen && state.selectedSeats.length === getTicketSeatUnits() && getTicketSeatUnits() > 0)
    if (id === 'terms') return state.agreed
    if (id === 'account') return state.account === 'guest' || (state.account === 'member' && Boolean(state.member))
    if (id === 'customer') return isCustomerValid()
    if (id === 'payment') return isPaymentValid()
    if (id === 'review') return true
    return false
  }

  function isCustomerValid() {
    const name = state.customer.name.trim()
    const kana = state.customer.nameKana.trim()
    const phone = getPhoneNumber()
    const email = state.customer.email.trim()
    const emailConfirm = state.customer.emailConfirm.trim()

    return Boolean(
      name &&
      kana &&
      isWithinMax(name, INPUT_LIMITS.name) &&
      isWithinMax(kana, INPUT_LIMITS.nameKana) &&
      isWithinMax(email, INPUT_LIMITS.email) &&
      /^[0-9]{2,5}[0-9]{2,5}[0-9]{3,5}$/.test(phone) &&
      isValidEmail(email) &&
      email === emailConfirm
    )
  }

  function getCustomerErrors() {
    const errors = {}
    const c = state.customer
    const name = c.name.trim()
    const kana = c.nameKana.trim()
    const phone = getPhoneNumber()
    const email = c.email.trim()
    const emailConfirm = c.emailConfirm.trim()
    if (name && !isWithinMax(name, INPUT_LIMITS.name)) errors.name = '40文字以内で入力してください。'
    if (kana && !isWithinMax(kana, INPUT_LIMITS.nameKana)) errors.nameKana = '60文字以内で入力してください。'
    if (phone && !/^[0-9]{10,11}$/.test(phone)) errors.tel = '10〜11桁の数字で入力してください。'
    if (email && !isValidEmail(email)) errors.email = 'メールアドレスの形式が正しくありません。'
    if (email && !isWithinMax(email, INPUT_LIMITS.email)) errors.email = '254文字以内で入力してください。'
    if (emailConfirm && email && email !== emailConfirm) errors.emailConfirm = 'メールアドレスが一致していません。'
    return errors
  }

  function getPaymentErrors() {
    if (state.payment !== 'credit') return {}
    return state.paymentErrors
  }

  function validatePaymentField(field, value) {
    if (field === 'cardNumber') {
      if (!value) return ''
      if (value.length < CARD_NUMBER_LENGTH) return `カード番号を${CARD_NUMBER_LENGTH}桁で入力してください。`
      if (!getCardBrand(value)) return 'VISA・Mastercard・JCB のいずれかをご利用ください。'
      return isLuhnValid(value) ? '' : 'カード番号が正しくありません。'
    }
    if (field === 'cardExpiry') {
      if (!value) return ''
      if (value.length < 5) return '有効期限を MM/YY の形式で入力してください。'
      return isValidCardExpiry(value) ? '' : '有効期限が正しくありません。'
    }
    if (field === 'cardCvc') {
      if (!value) return ''
      return value.length === CARD_CVC_LENGTH ? '' : `セキュリティコードを${CARD_CVC_LENGTH}桁で入力してください。`
    }
    if (field === 'cardHolder') {
      if (!value.trim()) return ''
      return isValidCardHolder(value) ? '' : 'カードに記載のとおり半角英字で入力してください。'
    }
    return ''
  }

  function isPaymentValid() {
    if (!state.payment) return false
    const d = state.paymentDetails
    if (state.payment === 'qr') return Boolean(d.qrProvider)
    if (state.payment === 'konbini') return Boolean(d.konbiniStore)
    if (state.payment === 'credit') {
      return isValidCardNumber(d.cardNumber)
        && isValidCardExpiry(d.cardExpiry)
        && d.cardCvc.length === CARD_CVC_LENGTH
        && isValidCardHolder(d.cardHolder)
    }
    return false
  }

  // カード番号とCVCは、クレジットカード以外を選んだとき・予約完了時・画面離脱時に保持しない。
  function clearCardSecrets() {
    state.paymentDetails.cardNumber = ''
    state.paymentDetails.cardCvc = ''
  }

  function getPaymentSummary() {
    const d = state.paymentDetails
    if (state.payment === 'credit') {
      return d.cardNumber ? `${getCardBrand(d.cardNumber)} **** ${d.cardNumber.slice(-4)}` : ''
    }
    if (state.payment === 'qr') return QR_PROVIDERS.find(item => item.id === d.qrProvider)?.label || ''
    if (state.payment === 'konbini') return KONBINI_STORES.find(item => item.id === d.konbiniStore)?.label || ''
    return ''
  }

  async function applyCoupon() {
    const code = normalizeCouponInput(state.couponInput)
    if (!code) {
      state.couponError = 'クーポンコードを入力してください。'
      state.couponCode = ''
      state.coupon = null
      render()
      return
    }

    state.couponApplying = true
    state.couponError = ''
    render()

    try {
      const result = await requestJSON('/api/reservations/coupon', {
        method: 'POST',
        body: JSON.stringify({
          movieId: String(state.movie.id),
          screen: String(state.screen),
          start: state.slot?.start || '',
          end: state.slot?.end || '',
          date: state.date || '',
          seats: state.selectedSeats,
          tickets: state.tickets,
          couponCode: code,
        }),
      })
      state.couponCode = result.code || code
      state.couponInput = result.code || code
      state.coupon = {
        code: result.code || code,
        label: result.name || 'クーポン',
        description: result.description || '割引を適用しました。',
        discount: Number(result.discount) || 0,
      }
      state.couponError = ''
    } catch (error) {
      state.couponCode = ''
      state.coupon = null
      state.couponError = getRequestErrorMessage(error)
    } finally {
      state.couponApplying = false
      render()
    }
  }

  async function refreshAvailability() {
    const key = getAvailabilityKey()
    if (!key || state.availabilityLoading || state.availabilityKey === key) return

    state.availabilityKey = key
    state.availabilityLoading = true

    try {
      const params = new URLSearchParams({
        movie: String(state.movie.id),
        screen: String(state.screen),
        start: state.slot.start,
        end: state.slot.end || '',
        date: state.date || '',
      })
      const result = await requestJSON(`/api/reservations/availability?${params.toString()}`)
      if (state.availabilityKey !== key) return

      const reserved = Array.isArray(result.reservedSeats) ? result.reservedSeats : []
      state.dbReservedSeats = reserved
      state.dbActiveSeats = Array.isArray(result.activeSeats) ? result.activeSeats : null
      if (state.selectedSeats.length) {
        const reservedSet = getUnavailableSeats()
        const nextSeats = state.selectedSeats.filter(seat => !reservedSet.has(seat))
        if (nextSeats.length !== state.selectedSeats.length) {
          state.selectedSeats = nextSeats
          state.agreed = false
          state.maxStep = Math.min(state.maxStep, getStepIndex('seat'))
          state.currentStep = Math.min(state.currentStep, state.maxStep)
        }
      }
    } catch {
      if (state.availabilityKey === key) {
        state.dbReservedSeats = []
        state.dbActiveSeats = null
      }
    } finally {
      if (state.availabilityKey === key) {
        state.availabilityLoading = false
        render()
      }
    }
  }

  async function completeReservation() {
    if (state.submittingReservation) return

    state.submittingReservation = true
    state.reservationError = ''
    render()

    try {
      const reservationBody = JSON.stringify({
        movieId: String(state.movie.id),
        screen: String(state.screen),
        start: state.slot?.start || '',
        end: state.slot?.end || '',
        date: state.date || '',
        seats: state.selectedSeats,
        tickets: state.tickets,
        couponCode: state.couponCode,
        paymentMethod: state.payment,
        paymentSummary: getPaymentSummary(),
        customer: {
          name: getCustomerName(),
          nameKana: state.customer.nameKana,
          email: state.customer.email,
          tel: getPhoneNumber(),
        },
      })
      const requestSignature = `${state.member?.id || 'guest'}:${reservationBody}`
      if (!state.reservationIdempotencyKey || state.reservationRequestSignature !== requestSignature) {
        state.reservationIdempotencyKey = createIdempotencyKey()
        state.reservationRequestSignature = requestSignature
      }

      const result = await requestJSON('/api/reservations', {
        method: 'POST',
        headers: {
          ...(state.memberToken ? getAuthHeaders(state.memberToken) : {}),
          'Idempotency-Key': state.reservationIdempotencyKey,
        },
        body: reservationBody,
      })

      state.confirmationNo = result.confirmationNo || result.reservationId || createConfirmationNo()
      // コンビニ払いは入金前の仮予約なので、完了画面で支払期限を案内する。
      state.unpaidReservation = result.status === 'pending'
        ? { dueAt: result.paymentDueAt, amount: result.amount, store: getPaymentSummary() }
        : null
      clearCardSecrets()
      state.currentStep = getStepIndex('complete')
      state.maxStep = state.currentStep
      state.submittingReservation = false
      state.dbReservedSeats = Array.from(new Set([...(state.dbReservedSeats || []), ...state.selectedSeats]))
      render()
    } catch (error) {
      state.submittingReservation = false
      state.reservationError = getRequestErrorMessage(error)
      state.availabilityKey = ''
      render()
    }
  }

  function getTotals() {
    const pricedTickets = getPricedTicketTypes()
    const ticketSubtotal = pricedTickets.reduce((sum, ticket) => sum + ticket.price * (state.tickets[ticket.id] || 0), 0)
    const screenSurcharge = getScreenSurcharge()
    const surcharge = screenSurcharge ? screenSurcharge.total : 0
    const subtotal = ticketSubtotal + surcharge
    const coupon = getAppliedCoupon()
    const discount = coupon ? Math.min(subtotal, Number(coupon.discount) || 0) : 0
    return {
      ticketSubtotal,
      surcharge,
      subtotal,
      discount,
      total: Math.max(0, subtotal - discount),
      serviceDay: isCurseServiceDay(state.date),
      screenSurcharge,
    }
  }

  function getPricedTicketTypes() {
    const serviceDay = isCurseServiceDay(state.date)
    return TICKET_TYPES.map(ticket => {
      const servicePrice = serviceDay && ticket.serviceDayEligible
        ? SERVICE_DAY_PRICE * ticket.seats
        : null
      return {
        ...ticket,
        basePrice: ticket.price,
        price: servicePrice || ticket.price,
        priceNote: servicePrice ? '呪いのサービスデー適用' : '',
      }
    })
  }

  function getScreenFee() {
    const screen = getScreen()
    const unitPrice = Number(screen?.threeDExtraFee ?? (screen?.is3d ? THREE_D_EXTRA_FEE : 0))
    if (!unitPrice) return null
    return {
      id: '3d',
      label: '3D追加料金',
      unitPrice,
      note: `スクリーン ${screen.num} は3D対応`,
    }
  }

  function getScreenSurcharge() {
    const screenFee = getScreenFee()
    const units = getTicketSeatUnits()
    if (!screenFee || !units) return null
    return {
      ...screenFee,
      units,
      total: screenFee.unitPrice * units,
    }
  }

  function getPricingNotices() {
    const notices = []
    const screenFee = getScreenFee()
    if (isCurseServiceDay(state.date)) {
      notices.push({
        title: '呪いのサービスデー',
        body: `毎月13日は中高生以上の券種が1席${formatYen(SERVICE_DAY_PRICE)}になります。`,
      })
    }
    if (screenFee) {
      notices.push({
        title: '3D追加料金',
        body: `${screenFee.note}のため、1席につき${formatYen(screenFee.unitPrice)}を自動加算します。`,
      })
    }
    return notices
  }

  function getTicketSeatUnits() {
    return getTicketUnitsFromState(state)
  }

  function getAppliedCoupon() {
    if (!state.couponCode) return null
    if (!state.coupon || state.coupon.code !== state.couponCode) return null
    return state.coupon
  }

  function getCustomerName() {
    return state.customer.name.trim()
  }

  function getPhoneNumber() {
    return state.customer.tel.trim()
  }

  function syncCustomerDerivedValues() {
    state.customer.tel = getPhoneNumber()
  }

  function syncCurrentStepAction() {
    const nextButton = stepRoot.querySelector('[data-action="next"]')
    if (nextButton) nextButton.disabled = !canProceed()
  }

  function syncCustomerErrors() {
    const errors = getCustomerErrors()
    stepRoot.querySelectorAll('[data-customer-error]').forEach(el => {
      const field = el.dataset.customerError
      el.textContent = errors[field] || ''
    })
  }

  function syncDiscardedCoupon() {
    stepRoot.querySelector('.coupon-success')?.remove()
    stepRoot.querySelector('[data-action="remove-coupon"]')?.remove()
    const totalLine = stepRoot.querySelector('.ticket-total-line')
    if (totalLine) totalLine.innerHTML = renderPaymentTotals(getTotals())
  }

  function syncPaymentErrors() {
    const errors = getPaymentErrors()
    stepRoot.querySelectorAll('[data-payment-error]').forEach(el => {
      el.textContent = errors[el.dataset.paymentError] || ''
    })
  }

  function syncAccountActions() {
    const loginButton = stepRoot.querySelector('[data-action="login-member"]')
    if (loginButton) loginButton.disabled = !isLoginValid() || state.login.loading

    const registerButton = stepRoot.querySelector('[data-action="register-member"]')
    if (registerButton) registerButton.disabled = state.join.loading
  }

  async function loginMember() {
    if (!isLoginValid() || state.login.loading) return

    state.login.loading = true
    state.login.error = ''
    render()

    try {
      const result = await requestMemberJSON('/api/members/login', {
        method: 'POST',
        body: JSON.stringify({
          identifier: state.login.identifier.trim(),
          password: state.login.password,
        }),
      })
      completeMemberAuth(result)
    } catch (error) {
      state.login.loading = false
      state.login.error = getRequestErrorMessage(error)
      render()
    }
  }

  async function registerMember() {
    if (state.join.loading) return
    syncJoinStateFromDOM()

    const validationMessage = getJoinValidationMessage()
    if (validationMessage) {
      state.join.error = validationMessage
      render()
      return
    }

    state.join.loading = true
    state.join.error = ''
    render()

    try {
      const result = await requestMemberJSON('/api/members/register', {
        method: 'POST',
        body: JSON.stringify({
          name: state.join.name.trim(),
          nameKana: state.join.nameKana.trim(),
          email: state.join.email.trim(),
          tel: state.join.tel.trim(),
          password: state.join.password,
          mailMagazine: Boolean(state.join.mailMagazine),
        }),
      })
      completeMemberAuth(result)
    } catch (error) {
      state.join.loading = false
      state.join.error = getRequestErrorMessage(error)
      render()
    }
  }

  async function logoutMember() {
    const token = state.memberToken
    clearMemberAuth()
    state.maxStep = state.currentStep
    render()

    if (!token) return
    try {
      await requestMemberJSON('/api/members/logout', {
        method: 'POST',
        headers: getAuthHeaders(token),
      })
    } catch {
      // Local logout should still complete even if the session has already expired.
    }
  }

  async function refreshMemberSession() {
    const token = state.memberToken
    if (!token) return

    try {
      const result = await requestMemberJSON('/api/members/me', {
        headers: getAuthHeaders(token),
      })
      if (result.member) {
        if (state.memberToken !== token) return
        applyMemberSession(result.member, token)
        render()
      }
    } catch {
      if (state.memberToken === token) {
        clearMemberAuth()
        render()
      }
    }
  }

  function completeMemberAuth(result) {
    if (!result?.member || !result?.token) {
      state.login.loading = false
      state.join.loading = false
      state.login.error = '会員情報の取得に失敗しました。'
      render()
      return
    }

    state.login = createLoginState()
    state.join = createJoinState()
    applyMemberSession(result.member, result.token)
    state.currentStep = getStepIndex('payment')
    state.maxStep = Math.max(state.maxStep, state.currentStep)
    render()
  }

  function applyMemberSession(member, token) {
    state.account = 'member'
    state.member = member
    state.memberToken = token
    state.mailMagazine = Boolean(member.mailMagazine)
    fillCustomerFromMember(member)
    writeMemberSession({ member, token })
  }

  function clearMemberAuth() {
    state.account = 'guest'
    state.member = null
    state.memberToken = ''
    state.login = createLoginState()
    state.join = createJoinState()
    state.customer = createCustomerState()
    state.mailMagazine = false
    removeMemberSession()
  }

  function fillCustomerFromMember(member) {
    state.customer = {
      ...state.customer,
      name: member.name || '',
      nameKana: member.nameKana || '',
      email: member.email || '',
      emailConfirm: member.email || '',
      tel: member.tel || '',
    }
  }

  function isLoginValid() {
    return Boolean(
      String(state.login.identifier || '').trim() &&
      String(state.login.password || '').trim() &&
      isWithinMax(state.login.identifier, INPUT_LIMITS.loginIdentifier) &&
      isWithinMax(state.login.password, INPUT_LIMITS.password)
    )
  }

  function getJoinValidationMessage() {
    const join = state.join
    const phone = String(join.tel || '').trim()
    const email = String(join.email || '').trim()
    const emailConfirm = String(join.emailConfirm || '').trim()
    const password = String(join.password || '')
    const passwordConfirm = String(join.passwordConfirm || '')

    if (!String(join.name || '').trim()) return '氏名を入力してください。'
    if (!String(join.nameKana || '').trim()) return '氏名（かな）を入力してください。'
    if (!isWithinMax(join.name, INPUT_LIMITS.name)) return '氏名は40文字以内で入力してください。'
    if (!isWithinMax(join.nameKana, INPUT_LIMITS.nameKana)) return '氏名（かな）は60文字以内で入力してください。'
    if (!/^[0-9]{2,5}[0-9]{2,5}[0-9]{3,5}$/.test(phone)) return '電話番号をハイフンなしで入力してください。'
    if (!isValidEmail(email)) return 'メールアドレスを正しく入力してください。'
    if (!isWithinMax(email, INPUT_LIMITS.email)) return 'メールアドレスは254文字以内で入力してください。'
    if (email !== emailConfirm) return '確認用メールアドレスが一致していません。'
    if (Array.from(password).length < 8) return 'パスワードは8文字以上で入力してください。'
    if (!isWithinMax(password, INPUT_LIMITS.password)) return 'パスワードは128文字以内で入力してください。'
    if (password !== passwordConfirm) return '確認用パスワードが一致していません。'

    return ''
  }


  function syncJoinStateFromDOM() {
    stepRoot.querySelectorAll('[data-register-field]').forEach((field) => {
      const fieldName = field.dataset.registerField
      if (!fieldName) return
      if (field.type === 'checkbox') {
        state.join[fieldName] = Boolean(field.checked)
        return
      }
      const nextValue = normalizeRegisterInput(fieldName, field.value)
      if (field.value !== nextValue) field.value = nextValue
      state.join[fieldName] = nextValue
    })
  }

  function getPayment() {
    return PAYMENT_METHODS.find(method => method.id === state.payment)
  }

  function getAvailabilityKey() {
    if (!state.movie?.id || !state.screen || !state.slot?.start) return ''
    return [
      state.movie.id,
      state.screen,
      state.slot.start,
      state.slot.end || '',
      state.date || '',
    ].join('|')
  }

  function getScreen() {
    return SCREENS.find(screen => screen.num === Number(state.screen))
  }

  function getSeatLayout(screen = getScreen()) {
    const seatCount = Number(screen?.seats) || 96
    const preset = seatLayoutForCapacity(seatCount)
    const colBlocks = preset.colBlocks && preset.colBlocks.length ? preset.colBlocks : [preset.columns]
    const rowBlocks = preset.rowBlocks && preset.rowBlocks.length ? preset.rowBlocks : [preset.rows]
    return {
      ...preset,
      seatCount,
      colBlocks,
      rowBlocks,
      colAisles: colBlocks.length - 1,
    }
  }

  function getUnavailableSeats() {
    const unavailable = new Set(state.dbReservedSeats || [])
    if (state.dbActiveSeats !== null) {
      const active = new Set(state.dbActiveSeats)
      for (const row of getSeatRows(getSeatLayout())) {
        for (const code of row.seats) {
          if (!active.has(code)) unavailable.add(code)
        }
      }
    }
    return unavailable
  }

  function updateUrl() {
    const url = new URL(location.href)
    url.pathname = '/booking'
    url.searchParams.set('movie', state.movie.id)
    url.searchParams.set('date', state.date)
    url.searchParams.set('step', FLOW_STEPS[state.currentStep].id)
    if (state.screen) url.searchParams.set('screen', state.screen)
    if (state.slot) {
      url.searchParams.set('start', state.slot.start)
      url.searchParams.set('end', state.slot.end)
    }
    history.replaceState({}, '', `${url.pathname}?${url.searchParams.toString()}`)
  }

  return function cleanupBooking() {
    disposed = true
    clearCardSecrets()
    stepRoot.removeEventListener('click', onClick)
    stepRoot.removeEventListener('input', onInput)
    stepRoot.removeEventListener('change', onChange)
    stepperRoot.removeEventListener('click', onStepperClick)
    timeoutIds.forEach((timeoutId) => window.clearTimeout(timeoutId))
    timeoutIds.clear()
    animationFrameIds.forEach((frameId) => window.cancelAnimationFrame(frameId))
    animationFrameIds.clear()
    document.documentElement.style.scrollBehavior = initialScrollBehavior
    if (previousScrollRestoration) history.scrollRestoration = previousScrollRestoration
  }
}

function createLoginState() {
  return {
    identifier: '',
    password: '',
    loading: false,
    error: '',
  }
}

function createPaymentDetailsState() {
  return {
    cardNumber: '',
    cardExpiry: '',
    cardCvc: '',
    cardHolder: '',
    qrProvider: '',
    konbiniStore: '',
  }
}

function createJoinState() {
  return {
    name: '',
    nameKana: '',
    email: '',
    emailConfirm: '',
    password: '',
    passwordConfirm: '',
    mailMagazine: false,
    loading: false,
    error: '',
  }
}

function createCustomerState(member = null) {
  return {
    name: member?.name || '',
    nameKana: member?.nameKana || '',
    email: member?.email || '',
    emailConfirm: member?.email || '',
    tel: member?.tel || '',
  }
}

function resolveMovie(params) {
  const requestedId = Number(params.get('movie') || params.get('id'))
  return requestedId ? MOVIES.find(movie => movie.id === requestedId) : MOVIES.find(movie => movie.screenSchedules.length)
}

function resolveInitialSlot(movie, params, date) {
  const requestedScreen = Number(params.get('screen'))
  const requestedStart = params.get('start')
  const requestedEnd = params.get('end')
  const slots = getAvailableSlots(movie).filter(item => item.slot.date === date)

  if (requestedScreen && requestedStart) {
    const matched = slots.find(item =>
      item.screen === requestedScreen &&
      item.slot.start === requestedStart &&
      (!requestedEnd || item.slot.end === requestedEnd)
    )
    return matched || null
  }

  return slots[0] || null
}

function getAvailableSlots(movie) {
  if (!movie || !Array.isArray(movie.screenSchedules)) return []
  return movie.screenSchedules.flatMap(schedule =>
    schedule.slots
      .filter(slot => slot.status !== 'soldout')
      .map(slot => ({ screen: schedule.screen, slot }))
  )
}

function getDefaultDate(movie) {
  // 当日以降で最初に上映がある日を選ぶ。見つからなければ週の先頭に戻す。
  const todayIndex = Math.max(0, DATES.indexOf(TODAY_DATE))
  const fromToday = DATES.slice(todayIndex).find(date => isPlayingDate(movie, date))
  return fromToday || DATES.find(date => isPlayingDate(movie, date)) || DATES[0]
}

function isPlayingDate(movie, date) {
  if (!movie) return true
  return isMoviePlayingOn(movie, date)
}

function createEmptyTickets() {
  return TICKET_TYPES.reduce((tickets, ticket) => {
    tickets[ticket.id] = 0
    return tickets
  }, {})
}

function getTicketUnitsFromState(state) {
  return getTicketUnitsFromTickets(state.tickets)
}

function getTicketUnitsFromTickets(tickets) {
  return TICKET_TYPES.reduce((sum, ticket) => sum + ticket.seats * (tickets[ticket.id] || 0), 0)
}

function getStepIndex(stepId) {
  const index = FLOW_STEPS.findIndex(step => step.id === stepId)
  return index >= 0 ? index : 0
}

function getSeatRows(layout) {
  let remaining = layout.seatCount
  return Array.from({ length: layout.rows }, (_, rowIndex) => {
    const seatTotal = Math.min(layout.columns, remaining)
    const label = rowLabel(rowIndex)
    remaining -= seatTotal
    return {
      label,
      seats: Array.from({ length: seatTotal }, (_, seatIndex) => `${label}${seatIndex + 1}`),
    }
  }).filter(row => row.seats.length > 0)
}

// 縦通路で区切る列ブロックに座席を分割する（合計が席数を超えないことを保証）
function splitSeatsIntoBlocks(seats, colBlocks) {
  const blocks = []
  let offset = 0
  for (const size of colBlocks) {
    blocks.push(seats.slice(offset, offset + size))
    offset += size
  }
  if (offset < seats.length) {
    blocks[blocks.length - 1] = blocks[blocks.length - 1].concat(seats.slice(offset))
  }
  return blocks.filter(block => block.length > 0)
}

// 列ブロックを縦通路トラックで連結した grid-template-columns 文字列を組み立てる
function buildSeatGridTemplate(colBlocks) {
  return colBlocks
    .map(count => `repeat(${count}, minmax(var(--seat-size, 30px), 1fr))`)
    .join(' var(--seat-aisle, 28px) ')
}

// 横通路を入れる行（各前後ブロックの最終行）の 0 始まりインデックス集合を返す
function getRowAisleIndices(rowBlocks) {
  const indices = new Set()
  let acc = 0
  for (let i = 0; i < rowBlocks.length - 1; i++) {
    acc += rowBlocks[i]
    indices.add(acc - 1)
  }
  return indices
}

function hashString(value) {
  return Array.from(String(value)).reduce((hash, char) => ((hash << 5) - hash + char.charCodeAt(0)) >>> 0, 0)
}

function createConfirmationNo() {
  return `R${String(Date.now() % 10000000000).padStart(10, '0')}`
}

function createIdempotencyKey() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID()
  return `reservation-${Date.now()}-${Math.random().toString(36).slice(2)}`
}

function normalizeCustomerInput(field, value) {
  if (String(field || '').startsWith('tel')) return normalizeDigits(value, INPUT_LIMITS.tel)
  if (field === 'name') return limitString(stripControlChars(value), INPUT_LIMITS.name)
  if (field === 'nameKana') return limitString(stripControlChars(value), INPUT_LIMITS.nameKana)
  if (field === 'email' || field === 'emailConfirm') return limitString(stripControlChars(value), INPUT_LIMITS.email)
  return limitString(stripControlChars(value), 100)
}

function normalizePaymentInput(field, value) {
  if (field === 'cardNumber') return normalizeDigits(value, INPUT_LIMITS.cardNumber)
  if (field === 'cardCvc') return normalizeDigits(value, INPUT_LIMITS.cardCvc)
  if (field === 'cardExpiry') return normalizeCardExpiry(value)
  if (field === 'cardHolder') return limitString(stripControlChars(value), INPUT_LIMITS.cardHolder).toUpperCase()
  return limitString(stripControlChars(value), 40)
}

function normalizeCardExpiry(value) {
  const digits = normalizeDigits(value, 4)
  if (digits.length <= 2) return digits
  return `${digits.slice(0, 2)}/${digits.slice(2)}`
}

function isValidCardNumber(digits) {
  return digits.length === CARD_NUMBER_LENGTH && Boolean(getCardBrand(digits)) && isLuhnValid(digits)
}

function isLuhnValid(digits) {
  let sum = 0
  let double = false
  for (let index = digits.length - 1; index >= 0; index -= 1) {
    let value = Number(digits[index])
    if (double) {
      value *= 2
      if (value > 9) value -= 9
    }
    sum += value
    double = !double
  }
  return sum % 10 === 0
}

function isValidCardExpiry(value) {
  const match = /^([0-9]{2})\/([0-9]{2})$/.exec(value)
  if (!match) return false
  const month = Number(match[1])
  if (month < 1 || month > 12) return false
  const now = new Date()
  const expiresAt = new Date(2000 + Number(match[2]), month, 1)
  if (expiresAt <= now) return false
  return expiresAt <= new Date(now.getFullYear() + CARD_EXPIRY_MAX_YEARS, now.getMonth(), 1)
}

function isValidCardHolder(value) {
  return /^[A-Z][A-Z' -]*[A-Z]$/.test(value.trim())
}

function getCardBrand(digits) {
  return CARD_BRANDS.find(brand => brand.pattern.test(digits))?.label || ''
}

function normalizeLoginInput(field, value) {
  if (field === 'password') return limitString(stripControlChars(value), INPUT_LIMITS.password)
  return limitString(stripControlChars(value), INPUT_LIMITS.loginIdentifier)
}

function normalizeRegisterInput(field, value) {
  if (String(field || '').startsWith('tel')) return normalizeDigits(value, INPUT_LIMITS.tel)
  if (field === 'name') return limitString(stripControlChars(value), INPUT_LIMITS.name)
  if (field === 'nameKana') return limitString(stripControlChars(value), INPUT_LIMITS.nameKana)
  if (field === 'email' || field === 'emailConfirm') return limitString(stripControlChars(value), INPUT_LIMITS.email)
  if (field === 'password' || field === 'passwordConfirm') return limitString(stripControlChars(value), INPUT_LIMITS.password)
  return limitString(stripControlChars(value), 100)
}

function normalizeCouponInput(value) {
  return limitString(String(value || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, ''), INPUT_LIMITS.coupon)
}

function normalizeDigits(value, maxLength) {
  return limitString(String(value || '').replace(/\D/g, ''), maxLength)
}

function limitString(value, maxLength) {
  return Array.from(String(value || '')).slice(0, maxLength).join('')
}

function isWithinMax(value, maxLength) {
  return Array.from(String(value || '')).length <= maxLength
}

function stripControlChars(value) {
  return String(value || '').replace(/[\u0000-\u001f\u007f-\u009f]/g, '')
}

function isValidEmail(value) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(value).trim())
}
