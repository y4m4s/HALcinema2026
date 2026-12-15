import { formatCount, formatYen } from '../../format'

export type Metric = 'sales' | 'tickets'

export function metricValue(value: number, metric: Metric) {
  return metric === 'sales' ? formatYen(value) : formatCount(value) + '枚'
}

export function growth(current: number, previous: number) {
  if (!previous) return '—'
  const rate = (current - previous) / previous * 100
  if (Math.abs(rate) < 0.05) return '±0.0%'
  return (rate > 0 ? '+' : '−') + Math.abs(rate).toFixed(1) + '%'
}

export function difference(current: number, previous: number, metric: Metric) {
  const delta = current - previous
  return (delta > 0 ? '+' : delta < 0 ? '−' : '±') + metricValue(Math.abs(delta), metric)
}
