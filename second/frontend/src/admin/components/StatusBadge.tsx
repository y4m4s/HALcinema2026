import { STATUS_LABELS } from '../constants'
import type { MovieStatus } from '../types'

export function StatusBadge({ status }: { status: MovieStatus }) {
  return (
    <span className={`admin-badge admin-badge--${status}`}>
      <span className="admin-badge__dot" aria-hidden="true" />
      {STATUS_LABELS[status]}
    </span>
  )
}
