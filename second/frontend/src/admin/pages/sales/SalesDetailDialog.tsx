import { useEffect, useRef, useState } from 'react'
import { formatCount, formatJstDateTime, formatJstShowtime, formatYen } from '../../format'
import { getSalesTransactionDetail } from '../../salesApi'
import { useSalesResource } from './useSalesQuery'

type SalesDetailDialogProps = {
  reservationNo: string
  onClose: () => void
}

const RESERVATION_STATUS: Record<string, string> = {
  confirmed: '確定',
  used: '利用済み',
  pending: '仮予約',
  expired: '期限切れ',
  cancelled: '取消',
}

const PAYMENT_STATUS: Record<string, string> = {
  paid: '支払い済み',
  unpaid: '未入金',
  failed: '失敗',
  refunded: '返金済み',
  cancelled: '取消',
}

const SEAT_PREVIEW_COUNT = 30

// 座席が多い予約（団体など）でもモーダルが長くなりすぎないよう、先頭だけ表示して残りは折りたたむ。
function SeatList({ seats }: { seats: string[] }) {
  const [expanded, setExpanded] = useState(false)
  if (seats.length === 0) return <>―</>
  const visible = expanded ? seats : seats.slice(0, SEAT_PREVIEW_COUNT)
  const hidden = seats.length - visible.length
  return (
    <>
      {visible.join('、')}
      {hidden > 0 && <> …ほか{formatCount(hidden)}席 </>}
      {seats.length > SEAT_PREVIEW_COUNT && (
        <button type="button" className="admin-link admin-sales-detail__toggle" onClick={() => setExpanded((prev) => !prev)}>
          {expanded ? '折りたたむ' : 'すべて表示'}
        </button>
      )}
    </>
  )
}

const loadDetail =(reservationNo: string, signal: AbortSignal) => getSalesTransactionDetail(reservationNo, signal)

// 明細の詳細。ページを移動せずにモーダルで確認する（GenreDialog と同じ作り）。
export function SalesDetailDialog({ reservationNo, onClose }: SalesDetailDialogProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null)
  const { state, retry } = useSalesResource(loadDetail, reservationNo)

  useEffect(() => {
    const dialog = dialogRef.current
    if (dialog && !dialog.open) dialog.showModal()
  }, [])

  return (
    <dialog
      ref={dialogRef}
      className="admin-dialog admin-dialog--wide"
      aria-labelledby="admin-sales-detail-title"
      onCancel={(event) => {
        event.preventDefault()
        onClose()
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <div className="admin-dialog__body">
        <h2 id="admin-sales-detail-title" className="admin-dialog__title">
          売上明細の詳細
        </h2>
        <p className="admin-dialog__hint admin-table__mono">予約番号 {reservationNo}</p>

        {state.kind === 'loading' && <p className="admin-state admin-state--inline">読み込み中…</p>}
        {state.kind === 'error' && (
          <div className="admin-state admin-state--inline" role="alert">
            <p>{state.message}</p>
            <button type="button" className="admin-btn admin-btn--secondary" onClick={retry}>
              再読み込み
            </button>
          </div>
        )}
        {state.kind === 'ready' && (
          <div className="admin-sales-detail">
            <dl className="admin-sales-detail__list">
              <div>
                <dt>映画</dt>
                <dd>{state.data.movieTitle}</dd>
              </div>
              <div>
                <dt>上映日時</dt>
                <dd>
                  {formatJstShowtime(state.data.startAt)}／{state.data.screenName}
                </dd>
              </div>
              <div>
                <dt>予約の状態</dt>
                <dd>{RESERVATION_STATUS[state.data.reservationStatus] ?? state.data.reservationStatus}</dd>
              </div>
              <div>
                <dt>座席数</dt>
                <dd>{formatCount(state.data.seats.length)}席</dd>
              </div>
              <div className="admin-sales-detail__full">
                <dt>座席</dt>
                <dd>
                  <SeatList seats={state.data.seats} />
                </dd>
              </div>
            </dl>

            <table className="admin-table admin-table--data admin-sales-detail__table">
              <caption className="admin-sales-detail__caption">料金の内訳</caption>
              <thead>
                <tr>
                  <th scope="col">項目</th>
                  <th scope="col" className="admin-table__num">数量</th>
                  <th scope="col" className="admin-table__num">単価</th>
                  <th scope="col" className="admin-table__num">金額</th>
                </tr>
              </thead>
              <tbody>
                {state.data.lines.map((line) => (
                  <tr key={line.ticketType}>
                    <th scope="row">{line.ticketType}</th>
                    <td className="admin-table__num">{formatCount(line.quantity)}枚</td>
                    <td className="admin-table__num">{formatYen(line.unitPrice)}</td>
                    <td className="admin-table__num">{formatYen(line.subtotal)}</td>
                  </tr>
                ))}
                {state.data.surchargeTotal > 0 && (
                  <tr>
                    <th scope="row">3D追加料金</th>
                    <td className="admin-table__num">{formatCount(state.data.seats.length)}席</td>
                    <td className="admin-table__num">{formatYen(state.data.surchargeUnitPrice)}</td>
                    <td className="admin-table__num">+{formatYen(state.data.surchargeTotal)}</td>
                  </tr>
                )}
                {state.data.discountAmount > 0 && (
                  <tr>
                    <th scope="row">クーポン割引（{state.data.couponName}）</th>
                    <td />
                    <td />
                    <td className="admin-table__num">−{formatYen(state.data.discountAmount)}</td>
                  </tr>
                )}
              </tbody>
              <tfoot>
                <tr>
                  <th scope="row">合計（支払い済み）</th>
                  <td />
                  <td />
                  <td className="admin-table__num">{formatYen(state.data.total)}</td>
                </tr>
              </tfoot>
            </table>

            <h3 className="admin-sales-detail__caption">支払い</h3>
            <ul className="admin-sales-detail__payments">
              {state.data.payments.map((payment, index) => (
                <li key={index}>
                  <span>{payment.method}</span>
                  <span>{PAYMENT_STATUS[payment.status] ?? payment.status}</span>
                  <span className="admin-table__mono">{payment.paidAt ? formatJstDateTime(payment.paidAt) : '―'}</span>
                  <span className="admin-table__num">{formatYen(payment.amount)}</span>
                </li>
              ))}
            </ul>
          </div>
        )}

        <div className="admin-dialog__footer">
          <p className="admin-dialog__count">日時は日本時間で表示しています</p>
          <div className="admin-dialog__actions">
            <button type="button" className="admin-btn admin-btn--secondary" onClick={onClose} autoFocus>
              閉じる
            </button>
          </div>
        </div>
      </div>
    </dialog>
  )
}
