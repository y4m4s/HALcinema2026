import { STATUS_LABELS } from '../constants'
import type { MovieStatus } from '../types'

export function StatusBadge({ status }: { status: MovieStatus }) {
  return (
    <span className={`admin-badge admin-badge--${status}`}>
      <img src={`/assets/admin/badge-dot-${status}.svg`} width={6} height={6} alt="" />
      {STATUS_LABELS[status]}
    </span>
  )
}
