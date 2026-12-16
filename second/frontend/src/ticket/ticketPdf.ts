import QRCode from 'qrcode'

// チケット発券（四次開発）の券面描画とPDF出力。
// 本来はラベルプリンタへ出力するが、今回は仮想プリンタとしてPDFを作る。
// 日本語フォントをPDFに埋め込まずに済むよう、券面はcanvasに描いて画像としてPDFへ貼る。

export type TicketIssueInfo = {
  issueNo: string
  issueType: 'issue' | 'reissue'
  channel: 'member' | 'guest' | 'admin'
  issuedBy: string
  reason: string
  status: 'active' | 'voided'
  issuedAt: string
  voidedBy?: string
  voidReason?: string
  voidedAt?: string
  qrPayload?: string
}

export type TicketLine = { code: string; name: string; count: number; price: number }

export type TicketData = {
  seatReissued?: Record<string, boolean>
  seatTypes: Record<string, string>
  seatIssues: Record<string, string>
  seatIssuedAt: Record<string, string>
  seatQR?: Record<string, string>
  admitted?: Record<string, boolean>
  reservationNo: string
  status: string
  movieTitle: string
  date: string
  start: string
  end: string
  screen: string
  seats: string[]
  tickets: TicketLine[]
  customerName: string
  paymentMethod: string
  paymentStatus: string
  amount: number
  issuable: boolean
  issue: TicketIssueInfo | null
  history?: TicketIssueInfo[]
}

// 券面サイズ（mm）。一般的な映画チケットに近い横長サイズ。
export const TICKET_WIDTH_MM = 180
export const TICKET_HEIGHT_MM = 80
const PX_PER_MM = 10
const FONT_SANS = "'Noto Sans JP', 'Hiragino Sans', 'Yu Gothic', Meiryo, sans-serif"
const FONT_MONO = "'DM Mono', Consolas, monospace"
const NAVY = '#0e1e38'
const ACCENT = '#2d6aa0'
const MUTED = '#5b6b84'

const WEEKDAYS = ['日', '月', '火', '水', '木', '金', '土']

export function formatTicketDate(date: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date)
  if (!match) return date || '-'
  const day = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3])).getDay()
  return `${match[1]}年${Number(match[2])}月${Number(match[3])}日（${WEEKDAYS[day]}）`
}

export function formatIssuedAt(value: string) {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value || '-'
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}/${pad(date.getMonth() + 1)}/${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

export function ticketLinesLabel(tickets: TicketLine[]) {
  return tickets.map((t) => `${t.name}×${t.count}`).join(' / ') || '-'
}

export async function ticketQRDataURL(payload: string, width = 480) {
  return QRCode.toDataURL(payload, { errorCorrectionLevel: 'M', margin: 1, width, color: { dark: NAVY, light: '#ffffff' } })
}

function loadImage(src: string) {
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image()
    image.onload = () => resolve(image)
    image.onerror = () => reject(new Error('QRコードの生成に失敗しました。'))
    image.src = src
  })
}

function fitText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number, size: number, weight = 700, family = FONT_SANS) {
  let current = size
  ctx.font = `${weight} ${current}px ${family}`
  while (current > 12 && ctx.measureText(text).width > maxWidth) {
    current -= 1
    ctx.font = `${weight} ${current}px ${family}`
  }
  return current
}

// 1行で読める大きさ（22px）まで縮めても入らない文字列は、2行に分けて描く。
function drawFittedText(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, maxWidth: number, size: number, weight: number, family: string) {
  ctx.font = `${weight} ${size}px ${family}`
  if (fitText(ctx, text, maxWidth, size, weight, family) >= 22 || ctx.measureText(text).width <= maxWidth) {
    ctx.fillText(text, x, y)
    return
  }
  const chars = Array.from(text)
  const half = Math.ceil(chars.length / 2)
  const lines = [chars.slice(0, half).join(''), chars.slice(half).join('')]
  let current = 22
  ctx.font = `${weight} ${current}px ${family}`
  while (current > 12 && lines.some((line) => ctx.measureText(line).width > maxWidth)) {
    current -= 1
    ctx.font = `${weight} ${current}px ${family}`
  }
  ctx.fillText(lines[0], x, y - current * 0.6)
  ctx.fillText(lines[1], x, y + current * 0.6)
}

function label(ctx: CanvasRenderingContext2D, text: string, x: number, y: number) {
  ctx.fillStyle = MUTED
  ctx.font = `500 22px ${FONT_SANS}`
  ctx.fillText(text, x, y)
}

// 1座席ぶんの券面を描く。seatIndex は seats の位置（座席がない予約は 0）。
export async function renderTicketCanvas(ticket: TicketData, seatIndex: number) {
  const payload = ticket.issuable && ticket.seatQR?.[ticket.seats[seatIndex]]
  if (!ticket.issue || !payload) throw new Error('有効な発券がありません。')
  const width = TICKET_WIDTH_MM * PX_PER_MM
  const height = TICKET_HEIGHT_MM * PX_PER_MM
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('券面を描画できませんでした。')
  if (document.fonts?.ready) await document.fonts.ready

  const stubX = 1300
  const seat = ticket.seats[seatIndex] || '-'
  const seatCount = Math.max(ticket.seats.length, 1)

  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, width, height)

  // 上部の帯
  ctx.fillStyle = NAVY
  ctx.fillRect(0, 0, stubX, 110)
  ctx.fillStyle = '#ffffff'
  ctx.font = `700 46px ${FONT_MONO}`
  ctx.textBaseline = 'middle'
  ctx.fillText('HAL CINEMA', 60, 56)
  ctx.font = `500 24px ${FONT_SANS}`
  ctx.textAlign = 'right'
  ctx.fillText(`入場券  ${seatIndex + 1} / ${seatCount}`, stubX - 50, 56)
  ctx.textAlign = 'left'
  ctx.textBaseline = 'alphabetic'
  if (ticket.seatReissued?.[seat]) {
    ctx.fillStyle = '#c0392b'
    ctx.font = `700 24px ${FONT_SANS}`
    ctx.fillText('再発行', 360, 64)
  }

  // 作品名
  ctx.fillStyle = NAVY
  fitText(ctx, ticket.movieTitle || '-', stubX - 120, 64)
  ctx.fillText(ticket.movieTitle || '-', 60, 200)

  // 日時・スクリーン
  label(ctx, '上映日時', 60, 268)
  ctx.fillStyle = NAVY
  ctx.font = `700 40px ${FONT_SANS}`
  ctx.fillText(`${formatTicketDate(ticket.date)}  ${ticket.start} – ${ticket.end}`, 60, 318)

  label(ctx, 'スクリーン', 60, 392)
  ctx.fillStyle = NAVY
  ctx.font = `700 44px ${FONT_SANS}`
  ctx.fillText(ticket.screen || '-', 60, 444)

  label(ctx, '座席', 520, 392)
  ctx.fillStyle = ACCENT
  ctx.font = `700 96px ${FONT_MONO}`
  ctx.fillText(seat, 520, 470)

  label(ctx, '券種', 860, 392)
  ctx.fillStyle = NAVY
  const seatType = ticket.seatTypes[seat]
  fitText(ctx, seatType, stubX - 900, 32, 700)
  ctx.fillText(seatType, 860, 440)

  // 下部の発券情報
  ctx.strokeStyle = 'rgba(14,30,56,0.18)'
  ctx.lineWidth = 2
  ctx.beginPath()
  ctx.moveTo(60, 540)
  ctx.lineTo(stubX - 50, 540)
  ctx.stroke()

  const rows: [string, string][] = [
    ['予約番号', ticket.reservationNo],
    ['発券番号', ticket.seatIssues[seat]],
    ['発券日時', formatIssuedAt(ticket.seatIssuedAt[seat])],
    ['お名前', `${ticket.customerName} 様`],
  ]
  rows.forEach(([name, value], index) => {
    const x = 60 + (index % 2) * 620
    const y = 600 + Math.floor(index / 2) * 70
    label(ctx, name, x, y)
    ctx.fillStyle = NAVY
    // 氏名は全角40文字まで入るので、欄の幅（次の列・ミシン目の手前まで）に収める。
    drawFittedText(ctx, value, x + 140, y, 440, 30, 600, index < 2 ? FONT_MONO : FONT_SANS)
  })
  ctx.fillStyle = MUTED
  ctx.font = `400 20px ${FONT_SANS}`
  ctx.fillText('※ 上映開始後の払い戻しはできません。入場時にQRコードを係員へご提示ください。', 60, 760)

  // ミシン目
  ctx.setLineDash([12, 12])
  ctx.strokeStyle = 'rgba(14,30,56,0.45)'
  ctx.beginPath()
  ctx.moveTo(stubX, 20)
  ctx.lineTo(stubX, height - 20)
  ctx.stroke()
  ctx.setLineDash([])

  // 半券（QRコード）
  ctx.fillStyle = '#f2f5fa'
  ctx.fillRect(stubX + 2, 0, width - stubX - 2, height)
  const qr = await loadImage(await ticketQRDataURL(payload))
  const qrSize = 380
  const qrX = stubX + (width - stubX - qrSize) / 2
  ctx.drawImage(qr, qrX, 150, qrSize, qrSize)
  ctx.textAlign = 'center'
  ctx.fillStyle = NAVY
  ctx.font = `700 26px ${FONT_SANS}`
  ctx.fillText(ticket.admitted?.[seat] || ticket.status === 'used' ? '入場済み' : '入場用QRコード', stubX + (width - stubX) / 2, 110)
  ctx.font = `700 52px ${FONT_MONO}`
  ctx.fillStyle = ACCENT
  ctx.fillText(seat, stubX + (width - stubX) / 2, 620)
  ctx.font = `500 22px ${FONT_MONO}`
  ctx.fillStyle = MUTED
  ctx.fillText(ticket.reservationNo, stubX + (width - stubX) / 2, 680)
  ctx.textAlign = 'left'

  // 外枠
  ctx.strokeStyle = NAVY
  ctx.lineWidth = 4
  ctx.strokeRect(2, 2, width - 4, height - 4)
  return canvas
}

// 座席ごとに1ページの券面PDFを作る。
export async function createTicketPdf(ticket: TicketData) {
  const { jsPDF } = await import('jspdf')
  const pdf = new jsPDF({ orientation: 'landscape', unit: 'mm', format: [TICKET_HEIGHT_MM, TICKET_WIDTH_MM], compress: true })
  pdf.setProperties({ title: `HALシネマ チケット ${ticket.reservationNo}`, author: 'HAL CINEMA', creator: 'HALシネマ チケット発券システム' })
  const seats = ticket.seats.filter(seat => ticket.seatQR?.[seat] && !ticket.admitted?.[seat])
  if (!seats.length || !ticket.issuable) throw new Error('出力できる座席がありません。')
  const pages = seats.length
  for (let index = 0; index < pages; index += 1) {
    if (index > 0) pdf.addPage([TICKET_HEIGHT_MM, TICKET_WIDTH_MM], 'landscape')
    const canvas = await renderTicketCanvas({ ...ticket, seats }, index)
    pdf.addImage(canvas.toDataURL('image/jpeg', 0.92), 'JPEG', 0, 0, TICKET_WIDTH_MM, TICKET_HEIGHT_MM)
  }
  return pdf
}

export function ticketPdfFileName(ticket: TicketData) {
  return `HALCINEMA_ticket_${ticket.reservationNo}_${ticket.issue?.issueNo ?? ''}.pdf`
}

// shouldSave は保存直前に呼ぶ。PDF作成中にログアウトや画面切替があったときは false を返して保存を止める。
export async function downloadTicketPdf(ticket: TicketData, shouldSave: () => boolean = () => true) {
  const pdf = await createTicketPdf(ticket)
  if (!shouldSave()) return false
  pdf.save(ticketPdfFileName(ticket))
  return true
}

export function ticketNotice(item: {status: string; ticketState?: string}) {
  if (item.status === 'used') return '入場済み'
  if (item.status !== 'confirmed') return ''
  switch (item.ticketState) {
    case 'ended': return '上映終了'
    case 'cancelled': return '上映中止'
    case 'unavailable': return '現在発券できません'
    case 'voided': return '発券取消済みです。窓口にお問い合わせください。'
    default: return ''
  }
}

export function checkTicketVersion(previous: TicketData, latest: TicketData) {
  if (!latest.issuable || !latest.issue || previous.issue?.issueNo !== latest.issue.issueNo ||
      previous.seats.some(seat => previous.seatQR?.[seat] !== latest.seatQR?.[seat])) {
    throw new Error('発券または入場状況が変わりました。最新の情報を確認してください。')
  }
}
