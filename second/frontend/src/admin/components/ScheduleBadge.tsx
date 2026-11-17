import { SCHEDULE_STATUSES, type DisplayStatus } from '../schedules'

export function ScheduleBadge({ status }: { status: DisplayStatus }) {
  return <span className={`admin-badge schedule-badge--${status}`}>
    <span className="admin-badge__dot" aria-hidden="true" />
    {SCHEDULE_STATUSES.find((option) => option.value === status)?.label}
  </span>
}
