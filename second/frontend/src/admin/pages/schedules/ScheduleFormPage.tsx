import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { AdminApiError } from '../../api/client'
import { listMovies } from '../../api/movies'
import { createSchedule, deleteSchedule, getSchedule, getScheduleOptions, listSchedules, updateSchedule } from '../../api/schedules'
import { AdminLayout } from '../../components/AdminLayout'
import { ScheduleDatePicker } from '../../components/ScheduleWeekPicker'
import { ScheduleDeleteDialog } from '../../components/ScheduleDeleteDialog'
import { Poster } from '../../components/Poster'
import { ADMIN_SCREEN_NAMES } from '../../constants'
import { navigate } from '../../navigation'
import { hasOverlap, jstParts, scheduleEnd, todayJST, validateScheduleInput, type Schedule, type ScheduleErrors, type ScheduleInput, type ScheduleOptions } from '../../schedules'
import type { AdminMovie } from '../../types'
import './schedules.css'

function Field({ name, label, error, children }: { name: string; label: string; error?: string; children: ReactNode }) {
  return <div className={`admin-field ${error ? 'is-invalid' : ''}`}><label className="admin-field__label" htmlFor={`schedule-${name}`}>{label}</label>{children}{error && <p className="admin-field__error" id={`schedule-${name}-error`}>{error}</p>}</div>
}

export function ScheduleFormPage({ scheduleId }: { scheduleId?: string }) {
  const [input, setInput] = useState<ScheduleInput>(() => {
    const requested = new URLSearchParams(window.location.search).get('date') || ''
    const date = /^\d{4}-\d{2}-\d{2}$/.test(requested) && jstParts(`${requested}T00:00:00+09:00`).date === requested ? requested : todayJST()
    return { movieId: '', screenId: '', date, startTime: '', status: 'draft', notes: '' }
  })
  const [movies, setMovies] = useState<AdminMovie[]>([])
  const [options, setOptions] = useState<ScheduleOptions | null>(null)
  const [original, setOriginal] = useState<Schedule | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [reload, setReload] = useState(0)
  const [errors, setErrors] = useState<ScheduleErrors>({})
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const [deleteOpen, setDeleteOpen] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [calendarOpen, setCalendarOpen] = useState(false)
  const [conflicts, setConflicts] = useState<Schedule[]>([])
  const [conflictsReady, setConflictsReady] = useState(false)
  const formRef = useRef<HTMLFormElement>(null)
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000)
    return () => window.clearInterval(timer)
  }, [])

  useEffect(() => {
    let active = true
    Promise.all([listMovies(), getScheduleOptions(), scheduleId ? getSchedule(scheduleId) : Promise.resolve(null)])
      .then(([data, opts, item]) => {
        if (!active) return
        setMovies(data); setOptions(opts); setOriginal(item)
        if (item) {
          const parts = jstParts(item.startAt)
          setInput({ movieId: item.movieId, screenId: item.screenId, date: parts.date, startTime: parts.time, status: item.status, notes: item.notes })
        }
        setLoading(false)
      })
      .catch((err: unknown) => { if (active) { setLoadError(err instanceof Error ? err.message : '読み込みに失敗しました'); setLoading(false) } })
    return () => { active = false }
  }, [scheduleId, reload])

  // Include adjacent dates when checking midnight showtimes on this screen.
  useEffect(() => {
    if (!input.screenId) return
    let active = true
    listSchedules({ screenId: input.screenId }).then((items) => {
      if (active) { setConflicts(items); setConflictsReady(true) }
    }).catch(() => { if (active) setConflictsReady(false) })
    return () => { active = false }
  }, [input.screenId])

  const movie = movies.find((m) => m.id === input.movieId)
  const [hour, minute = ''] = input.startTime.split(':')
  const structural = !original || input.movieId !== original.movieId || input.screenId !== original.screenId || input.date !== jstParts(original.startAt).date || input.startTime !== jstParts(original.startAt).time
  const endAt = !structural && original ? original.endAt : scheduleEnd(input.date, input.startTime, movie?.durationMin ?? 0)
  const startAt = `${input.date}T${input.startTime}:00+09:00`
  const overlapping = Boolean(options && endAt && input.status !== 'cancelled' && structural && conflictsReady && hasOverlap(startAt, endAt, input.screenId, conflicts, options.preparationMinutes, original?.id))
  const ended = Boolean(original && new Date(original.endAt).getTime() <= now)
  const cancelled = original?.status === 'cancelled'
  const structureLocked = ended || cancelled || Boolean(original?.reservationCount)
  const setValue = <K extends keyof ScheduleInput>(key: K, value: ScheduleInput[K]) => {
    setInput((old) => ({ ...old, [key]: value })); setErrors((old) => ({ ...old, [key]: undefined }))
    if (key === 'screenId') setConflictsReady(false)
  }
  const fieldProps = (key: keyof ScheduleInput) => ({ id: `schedule-${key}`, name: key, 'aria-invalid': Boolean(errors[key]), 'aria-describedby': errors[key] ? `schedule-${key}-error` : undefined })
  const focusError = (fieldErrors: ScheduleErrors) => {
    const first = Object.keys(fieldErrors)[0]
    if (first) formRef.current?.querySelector<HTMLElement>(`[name="${first}"]`)?.focus()
  }
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (saving || deleting || ended) return
    const fields = validateScheduleInput(input)
    if (structural && new Date(startAt).getTime() <= Date.now()) fields.startTime = '未来の上映日時を指定してください'
    if (overlapping) fields.startTime = `同じスクリーンの上映と重複しています。前後に${options?.preparationMinutes}分の準備時間を確保してください。`
    setErrors(fields); setError('')
    if (Object.keys(fields).length) { focusError(fields); return }
    setSaving(true)
    try {
      const item = scheduleId ? await updateSchedule(scheduleId, input) : await createSchedule(input)
      navigate(`/admin/schedules?date=${jstParts(item.startAt).date}`, { flash: `「${item.movieTitle}」の上映回を${scheduleId ? '更新' : '登録'}しました。` })
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存に失敗しました')
      if (err instanceof AdminApiError) { setErrors(err.fieldErrors as ScheduleErrors); focusError(err.fieldErrors as ScheduleErrors) }
      setSaving(false)
    }
  }
  const deleteReason = ended ? '終了済みのため削除できません' : cancelled ? '中止履歴を保持します' : original?.reservationCount ? '予約履歴があるため削除できません' : ''
  const remove = async () => {
    if (!original || deleting || deleteReason) return
    setDeleting(true); setError('')
    try {
      await deleteSchedule(original.id)
      navigate(`/admin/schedules?date=${jstParts(original.startAt).date}`, { flash: '上映回を削除しました。' })
    } catch (err) {
      setError(err instanceof Error ? err.message : '削除に失敗しました')
      setDeleting(false); setDeleteOpen(false)
    }
  }
  const listPath = `/admin/schedules?date=${encodeURIComponent(input.date)}`
  return <AdminLayout active="schedules" eyebrow={`ADMIN / SCHEDULES / ${scheduleId ? 'EDIT' : 'NEW'}`} title={scheduleId ? ADMIN_SCREEN_NAMES.scheduleEdit : ADMIN_SCREEN_NAMES.scheduleNew} actions={<a className="admin-btn admin-btn--secondary" href={listPath}>一覧へ戻る</a>}>
    {loading ? <p className="admin-card admin-state" role="status">読み込み中…</p> : loadError ? <div className="admin-card admin-state" role="alert"><p>{loadError}</p><button className="admin-btn admin-btn--secondary" onClick={() => { setLoadError(''); setLoading(true); setReload((v) => v + 1) }}>再読み込み</button></div> : <>
      {ended && <p className="admin-alert admin-alert--error schedule-form-notice" role="alert">終了済みの上映回は編集できません。</p>}
      {cancelled && <p className="admin-alert schedule-form-notice" role="status">中止履歴を保持します。備考のみ変更できます。</p>}
      {!ended && !cancelled && Boolean(original?.reservationCount) && <p className="admin-alert schedule-form-notice" role="status">{original?.hasActiveReservations ? '予約または仮押さえがあるため、備考のみ編集できます。下書きへの変更・上映中止・削除はできません。' : '予約履歴があるため、作品・日時・スクリーンの変更と削除はできません。'}</p>}
      {movies.length === 0 && <p className="admin-alert schedule-form-notice">作品がありません。<a className="admin-link" href="/admin/movies/new">映画情報を登録</a>してください。</p>}
      {error && <p className="admin-alert admin-alert--error schedule-form-notice" role="alert">{error}</p>}
      <form className="admin-form schedule-form schedule-form--compact" ref={formRef} onSubmit={(e) => void submit(e)} noValidate aria-busy={saving}>
        <div className="admin-card schedule-editor">
          <aside className="schedule-editor__movie" aria-label="選択中の映画">
            <p className="schedule-movie-preview__eyebrow">上映作品</p>
            <Poster url={movie?.posterUrl ?? ''} title={movie?.title ?? ''} size="md" />
            {movie ? <div className="schedule-movie-preview__info"><h2>{movie.title}</h2>{movie.titleEn && <p className="admin-field__hint">{movie.titleEn}</p>}<div className="schedule-movie-preview__tags"><span>{movie.durationMin}分</span>{movie.rating && <span>{movie.rating}</span>}{movie.genre && <span>{movie.genre}</span>}</div>{movie.director && <p className="admin-field__hint">監督：{movie.director}</p>}</div> : null}
          </aside>
          <div className="schedule-editor__content">
        <fieldset className="schedule-fields" disabled={saving || deleting || ended}>
          <legend className="admin-visually-hidden">上映回の設定</legend>
          <Field name="movieId" label="上映作品（必須）" error={errors.movieId}><select className="admin-input" {...fieldProps('movieId')} value={input.movieId} disabled={structureLocked} required onChange={(e) => setValue('movieId', e.target.value)}><option value="">作品を選択</option>{movies.map((m) => <option key={m.id} value={m.id}>{m.title}（{m.durationMin}分）</option>)}</select></Field>
          <Field name="date" label="上映日（必須）" error={errors.date}>
            <button type="button" className="admin-input schedule-date-trigger" {...fieldProps('date')} disabled={structureLocked} aria-required="true" aria-haspopup="dialog" aria-expanded={calendarOpen} onClick={() => setCalendarOpen(true)}>
              <span>{input.date ? input.date.replaceAll('-', '/') : '上映日を選択'}</span>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true"><rect x="3" y="5" width="18" height="16" rx="3" stroke="currentColor" strokeWidth="1.5"/><path d="M3 10h18M8 3v4M16 3v4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"/></svg>
            </button>
          </Field>
          <div className="admin-form__row admin-form__row--2">
            <Field name="startTime" label="開始時刻（必須）" error={errors.startTime}>
              <div className="schedule-time">
                <select className="admin-input" {...fieldProps('startTime')} aria-label="開始時刻（時）" value={hour} disabled={structureLocked} required
                  onChange={(e) => setValue('startTime', e.target.value + ':' + (Number(minute) % 5 === 0 ? minute : ''))}>
                  <option value="">時</option>
                  {Array.from({ length: 24 }, (_, i) => String(i).padStart(2, '0')).map((h) => <option key={h}>{h}</option>)}
                </select>
                <span aria-hidden="true">:</span>
                <select className="admin-input" {...fieldProps('startTime')} id="schedule-startMinute" name="startMinute" aria-label="開始時刻（分）" value={minute} disabled={structureLocked} required
                  onChange={(e) => setValue('startTime', hour + ':' + e.target.value)}>
                  <option value="">分</option>
                  {Number(minute) % 5 !== 0 && <option disabled>{minute}</option>}
                  {Array.from({ length: 12 }, (_, i) => String(i * 5).padStart(2, '0')).map((m) => <option key={m}>{m}</option>)}
                </select>
              </div>
            </Field>
            <div className="admin-field">
              <span className="admin-field__label" id="schedule-end-label">終了予定時刻（自動計算）</span>
              <output className="schedule-end-result" id="schedule-end" aria-labelledby="schedule-end-label" aria-live="polite">
                {endAt ? <time dateTime={endAt}>{jstParts(endAt).date} {jstParts(endAt).time}</time> : <span aria-label="未計算">—</span>}
              </output>
            </div>
          </div>
          <div className="admin-form__row admin-form__row--2">
            <Field name="screenId" label="スクリーン（必須）" error={errors.screenId}><select className="admin-input" {...fieldProps('screenId')} value={input.screenId} disabled={structureLocked} required onChange={(e) => setValue('screenId', e.target.value)}><option value="">スクリーンを選択</option>{options?.screens.map((screen) => <option key={screen.id} value={screen.id}>{screen.name}（{screen.type}・{screen.capacity}席）</option>)}</select></Field>
            <Field name="status" label="公開状態（必須）" error={errors.status}><select className="admin-input" {...fieldProps('status')} value={input.status} disabled={cancelled || original?.hasActiveReservations} required onChange={(e) => setValue('status', e.target.value as ScheduleInput['status'])}><option value="draft">下書き</option><option value="published">公開</option>{scheduleId && <option value="cancelled">中止</option>}</select></Field>
          </div>
          {overlapping && <p className="admin-alert admin-alert--error" role="alert">同じスクリーンの上映と重複しています。前後{options?.preparationMinutes}分の準備時間を確保してください。</p>}
          <Field name="notes" label="備考" error={errors.notes}><textarea className="admin-input admin-textarea" {...fieldProps('notes')} value={input.notes} onChange={(e) => setValue('notes', e.target.value)} /></Field>
        </fieldset>
        <div className="schedule-form-actions schedule-form-actions--with-delete">
          {original && <button type="button" className="admin-btn admin-btn--danger" disabled={saving || deleting || Boolean(deleteReason)} title={deleteReason || undefined} onClick={() => setDeleteOpen(true)}>上映回を削除</button>}
          <div className="schedule-form-actions__save"><a className="admin-btn admin-btn--secondary" href={listPath}>一覧へ戻る</a><button className="admin-btn admin-btn--primary" type="submit" disabled={saving || deleting || ended || !movies.length}>{saving ? '保存中…' : scheduleId ? '変更を保存' : '上映回を登録'}</button></div>
        </div>
          </div>
        </div>
      </form>
      {deleteOpen && original && <ScheduleDeleteDialog item={original} busy={deleting} onCancel={() => setDeleteOpen(false)} onConfirm={() => void remove()} />}
      {calendarOpen && <ScheduleDatePicker date={input.date || todayJST()} onClose={() => setCalendarOpen(false)} onApply={(date) => { setValue('date', date); setCalendarOpen(false) }} />}
    </>}
  </AdminLayout>
}
