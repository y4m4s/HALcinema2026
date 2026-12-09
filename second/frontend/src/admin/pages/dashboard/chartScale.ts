// 棒グラフの縦軸の目盛り。最大値を少し上回るきりのよい値（1・2・2.5・5 × 10のべき乗の刻み）で区切る。
// 例：最大 61,100 → 0 / 20,000 / 40,000 / 60,000 / 80,000
export function niceTicks(max: number, count = 4): number[] {
  if (!(max > 0)) return [0]
  const raw = max / count
  const magnitude = 10 ** Math.floor(Math.log10(raw))
  // 円の目盛りなので、刻みは1円未満にしない
  const step = Math.max(1, ([1, 2, 2.5, 5, 10].find((n) => n * magnitude >= raw) ?? 10) * magnitude)
  const top = Math.ceil(max / step) * step
  return Array.from({ length: Math.round(top / step) + 1 }, (_, index) => index * step)
}
