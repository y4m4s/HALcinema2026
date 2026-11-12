import { useEffect, useRef } from 'react'
import { jstParts, type Schedule } from '../schedules'

export function ScheduleDeleteDialog({ item, busy, onCancel, onConfirm }: {
  item: Schedule; busy: boolean; onCancel: () => void; onConfirm: () => void
}) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null
    dialogRef.current?.showModal()
    return () => previous?.focus()
  }, [])
  const start = jstParts(item.startAt)
  return <dialog className="admin-dialog schedule-delete-dialog" ref={dialogRef} aria-labelledby="schedule-delete-title" aria-describedby="schedule-delete-description" onCancel={(e) => { e.preventDefault(); if (!busy) onCancel() }}>
    <div className="admin-dialog__body">
      <div className="schedule-delete-dialog__icon" aria-hidden="true"><svg width="24" height="24" viewBox="0 0 24 24" fill="none"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></svg></div>
      <h2 className="admin-dialog__title" id="schedule-delete-title">上映回を削除しますか？</h2>
      <div className="schedule-delete-dialog__show"><strong>{item.movieTitle}</strong><span>{start.date} {start.time} · {item.screenName}</span></div>
      <p id="schedule-delete-description" className="schedule-delete-dialog__warning">削除した上映回は元に戻せません。</p>
      <div className="admin-dialog__actions">
        <button type="button" className="admin-btn admin-btn--secondary" autoFocus disabled={busy} onClick={onCancel}>キャンセル</button>
        <button type="button" className="admin-btn admin-btn--danger" disabled={busy} onClick={onConfirm}>{busy ? '削除中…' : '削除する'}</button>
      </div>
    </div>
  </dialog>
}
