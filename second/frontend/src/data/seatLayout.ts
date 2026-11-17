// 購入画面と管理画面で共通の座席配置。通路の位置は座席数ごとに決まる。
export type SeatLayout = {
  rows: number
  columns: number
  colBlocks: number[]
  rowBlocks: number[]
}

export const SCREEN_SEAT_LAYOUTS: Record<number, SeatLayout> = {
  200: { rows: 10, columns: 20, colBlocks: [7, 6, 7], rowBlocks: [3, 4, 3] },
  120: { rows: 8, columns: 15, colBlocks: [5, 5, 5], rowBlocks: [4, 4] },
  70: { rows: 7, columns: 10, colBlocks: [5, 5], rowBlocks: [7] },
}

export function seatLayoutForCapacity(seatCount: number): SeatLayout {
  const preset = SCREEN_SEAT_LAYOUTS[seatCount]
  if (preset) return preset
  const columns = seatCount >= 160 ? 20 : seatCount >= 100 ? 15 : 10
  const rows = Math.ceil(seatCount / columns)
  return { rows, columns, colBlocks: [columns], rowBlocks: [rows] }
}

export function rowLabel(index: number) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'
  if (index < alphabet.length) return alphabet[index]
  return `${alphabet[Math.floor(index / alphabet.length) - 1]}${alphabet[index % alphabet.length]}`
}
