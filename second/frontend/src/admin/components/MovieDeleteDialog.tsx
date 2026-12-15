import { useEffect, useRef } from 'react'
import type { AdminMovie } from '../types'

// 映画の削除前に表示する確認ダイアログ。上映回の削除（ScheduleDeleteDialog）と同じ見た目・操作にそろえる。
export function MovieDeleteDialog({ movie, busy, onCancel, onConfirm }: {
  movie: AdminMovie; busy: boolean; onCancel: () => void; onConfirm: () => void
}) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null
    dialogRef.current?.showModal()
    return () => previous?.focus()
  }, [])
  return <dialog className="admin-dialog movie-delete-dialog" ref={dialogRef} aria-labelledby="movie-delete-title" aria-describedby="movie-delete-description" onCancel={(e) => { e.preventDefault(); if (!busy) onCancel() }}>
    <div className="admin-dialog__body">
      <div className="movie-delete-dialog__icon" aria-hidden="true"><svg width="24" height="24" viewBox="0 0 24 24" fill="none"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></svg></div>
      <h2 className="admin-dialog__title" id="movie-delete-title">映画を削除しますか？</h2>
      <div className="movie-delete-dialog__movie"><strong>{movie.title}</strong>{movie.titleEn && <span>{movie.titleEn}</span>}</div>
      <p id="movie-delete-description" className="movie-delete-dialog__warning">削除した映画は元に戻せません。</p>
      <div className="admin-dialog__actions">
        <button type="button" className="admin-btn admin-btn--secondary" autoFocus disabled={busy} onClick={onCancel}>キャンセル</button>
        <button type="button" className="admin-btn admin-btn--danger" disabled={busy} onClick={onConfirm}>{busy ? '削除中…' : '削除する'}</button>
      </div>
    </div>
  </dialog>
}
