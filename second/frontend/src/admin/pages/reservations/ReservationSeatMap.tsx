import { SCREEN_SEAT_LAYOUTS, rowLabel } from '../../../data/seatLayout'
import type { AdminSeat } from '../../reservationTypes'

function capacityForScreen(screenId: string) {
  const number = Number(screenId.match(/\d+$/)?.[0])
  return number >= 1 && number <= 3 ? 200 : number >= 4 && number <= 5 ? 120 : 70
}

type Props = {
  seats: AdminSeat[]
  screenId: string
  selectedCodes: string[]
  canSelect: (seat: AdminSeat) => boolean
  onSelect: (seat: AdminSeat) => void
}

export function ReservationSeatMap({ seats, screenId, selectedCodes, canSelect, onSelect }: Props) {
  const layout = SCREEN_SEAT_LAYOUTS[capacityForScreen(screenId)]
  const seatsByCode = new Map(seats.map((seat) => [seat.code, seat]))
  const rowAisles = new Set(layout.rowBlocks.slice(0, -1).map((_, index) =>
    layout.rowBlocks.slice(0, index + 1).reduce((sum, count) => sum + count, 0)))
  const mappedCodes = new Set<string>()
  const seatButton = (seat: AdminSeat) => {
    const selected = selectedCodes.includes(seat.code)
    const reserved = Boolean(seat.reservationNo)
    const state = !seat.active ? '販売停止' : reserved ? '予約中' : '空席'
    return <button type="button" key={seat.id}
      className={`reservation-seat${reserved ? ' is-reserved' : ''}${!seat.active ? ' is-inactive' : ''}${selected ? ' is-selected' : ''}`}
      aria-label={`${seat.code} ${state}${selected ? ' 選択中' : ''}`} aria-pressed={selected}
      title={`${seat.code} · ${state}${reserved ? ` · ${seat.reservationNo}` : ''}`}
      disabled={!canSelect(seat)} onClick={() => onSelect(seat)}>{seat.code}</button>
  }

  return <>
    <div className="reservation-seatmap-container" role="region" aria-label="座席配置">
      <div className="reservation-seatmap" style={{
        maxWidth: `calc(${layout.columns} * var(--reservation-seat-size) + ${(layout.colBlocks.length - 1) * 20 + (layout.columns + layout.colBlocks.length - 2) * 4 + 52}px)`,
      }}>
        <div className="reservation-screen">SCREEN</div>
        {Array.from({ length: layout.rows }, (_, rowIndex) => {
          const row = rowLabel(rowIndex)
          let column = 0
          return <div className={`reservation-seat-row${rowAisles.has(rowIndex + 1) ? ' has-aisle-after' : ''}`} key={row}>
            <span className="reservation-row-label">{row}</span>
            <div className="reservation-seat-row-grid" style={{
              gridTemplateColumns: layout.colBlocks.map((block) => `repeat(${block}, minmax(0, 1fr))`).join(' clamp(4px, 2.5cqw, 20px) '),
            }}>
              {layout.colBlocks.map((block, blockIndex) => <div key={blockIndex} style={{ display: 'contents' }}>
                {blockIndex > 0 && <span aria-hidden="true" />}
                {Array.from({ length: block }, () => {
                  const code = `${row}${++column}`
                  mappedCodes.add(code)
                  const seat = seatsByCode.get(code)
                  return seat ? seatButton(seat) : <span key={code} aria-hidden="true" />
                })}
              </div>)}
            </div>
            <span className="reservation-row-label">{row}</span>
          </div>
        })}
      </div>
    </div>
    {seats.some((seat) => !mappedCodes.has(seat.code)) && <div className="reservation-extra-seats">
      <span>追加座席</span>{seats.filter((seat) => !mappedCodes.has(seat.code)).map(seatButton)}
    </div>}
    <div className="reservation-seat-legend">
      <span><i />空席</span>
      <span><i className="is-reserved" />予約中</span>
      <span><i className="is-selected" />選択中</span>
      <span><i className="is-inactive" />販売停止</span>
    </div>
  </>
}
