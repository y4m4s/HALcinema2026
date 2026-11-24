export function ScheduleNotesBadge({ notes, compact = false }: { notes: string; compact?: boolean }) {
  if (!notes?.trim()) return null
  return <span className="admin-badge schedule-notes-badge">
    <svg width="12" height="12" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M4 2h6l3 3v9H3V2h1ZM9 2v4h4M5 9h6M5 11h4" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" /></svg>
    {compact ? '備考' : '備考あり'}
  </span>
}
