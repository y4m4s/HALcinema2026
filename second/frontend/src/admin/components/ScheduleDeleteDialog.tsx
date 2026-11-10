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
  return <dialog className="admin-dialog" ref={dialogRef} aria-labelledby="schedule-delete-title" aria-describedby="schedule-delete-description" onCancel={(e) => { e.preventDefault(); if (!busy) onCancel() }}>
    <div className="admin-dialog__body">
      <h2 className="admin-dialog__title" id="schedule-delete-title">上映回を削除しますか？</h2>
      <p id="schedule-delete-description">「{item.movieTitle}」<br />{start.date} {start.time} · {item.screenName}<br />削除した上映回は元に戻せません。</p>
      <div className="admin-dialog__actions">
        <button type="button" className="admin-btn admin-btn--secondary" autoFocus disabled={busy} onClick={onCancel}>キャンセル</button>
        <button type="button" className="admin-btn admin-btn--danger" disabled={busy} onClick={onConfirm}>{busy ? '削除中…' : '削除する'}</button>
      </div>
    </div>
  </dialog>
}
