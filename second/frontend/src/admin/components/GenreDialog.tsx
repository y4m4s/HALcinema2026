import { useEffect, useRef, useState } from 'react'

type GenreDialogProps = {
  options: string[]
  selected: string[]
  onClose: () => void
  onApply: (genres: string[]) => void
}

// 開いている間だけ表示する。モーダルの中では下書きとして選び、「決定する」で初めてフォームに反映する。
export function GenreDialog({ options, selected, onClose, onApply }: GenreDialogProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null)
  const [draft, setDraft] = useState<string[]>(selected)

  useEffect(() => {
    const dialog = dialogRef.current
    if (dialog && !dialog.open) dialog.showModal()
  }, [])

  const toggle = (genre: string) =>
    setDraft((prev) => (prev.includes(genre) ? prev.filter((g) => g !== genre) : [...prev, genre]))

  // 並び順は選択肢の順にそろえる。
  const apply = () => onApply(options.filter((genre) => draft.includes(genre)))

  return (
    <dialog
      ref={dialogRef}
      className="admin-dialog"
      aria-labelledby="admin-genre-dialog-title"
      onCancel={(event) => {
        event.preventDefault()
        onClose()
      }}
      onClick={(event) => {
        // 背景（ダイアログの外側）をクリックしたら閉じる
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <div className="admin-dialog__body">
        <h2 id="admin-genre-dialog-title" className="admin-dialog__title">
          ジャンルを選ぶ
        </h2>
        <p className="admin-dialog__hint">複数選択できます</p>
        <fieldset className="admin-genres">
          <legend className="admin-visually-hidden">ジャンル</legend>
          <div className="admin-genres__list">
            {options.map((genre) => (
              <label key={genre} className="admin-chip">
                <input
                  type="checkbox"
                  value={genre}
                  className="admin-visually-hidden"
                  checked={draft.includes(genre)}
                  onChange={() => toggle(genre)}
                />
                {genre}
              </label>
            ))}
          </div>
        </fieldset>
        <div className="admin-dialog__footer">
          <p className="admin-dialog__count" aria-live="polite">
            {draft.length}件選択中
          </p>
          <div className="admin-dialog__actions">
            <button type="button" className="admin-btn admin-btn--secondary" onClick={onClose}>
              キャンセル
            </button>
            <button type="button" className="admin-btn admin-btn--primary" onClick={apply}>
              決定する
            </button>
          </div>
        </div>
      </div>
    </dialog>
  )
}
