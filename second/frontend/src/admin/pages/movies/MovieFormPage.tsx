import { useEffect, useId, useRef, useState, type DragEvent, type FormEvent, type ReactNode } from 'react'
import { AdminApiError } from '../../api/client'
import { createMovie, getMovie, updateMovie } from '../../api/movies'
import { AdminLayout } from '../../components/AdminLayout'
import { GenreDialog } from '../../components/GenreDialog'
import { MovieDeleteDialog } from '../../components/MovieDeleteDialog'
import { ScheduleWeekPicker } from '../../components/ScheduleWeekPicker'
import { GENRE_OPTIONS, POSTER_TYPES, RATING_OPTIONS, STATUS_OPTIONS, SYNOPSIS_MAX } from '../../constants'
import { fileNameFromUrl, formatDateTime, formatFileSize, isValidDate, todayJst } from '../../format'
import { navigate } from '../../navigation'
import type { AdminMovie, MovieFieldErrors, MovieInput, MovieStatus } from '../../types'
import { useMovieDeletion } from '../../useMovieDeletion'
import { validateMovieInput } from '../../validation'
import './movies.css'

type FormValues = {
  title: string
  rating: string
  screeningStartDate: string
  durationMin: string
  genres: string[]
  director: string
  cast: string
  synopsis: string
  publication: MovieInput['publication']
  status: MovieStatus
}

const EMPTY_VALUES: FormValues = {
  title: '',
  rating: 'G',
  screeningStartDate: '',
  durationMin: '',
  genres: [],
  director: '',
  cast: '',
  synopsis: '',
  publication: 'draft',
  status: 'coming',
}

const FIELD_ORDER: (keyof MovieInput)[] = [
  'poster', 'publication', 'status', 'title', 'rating', 'screeningStartDate', 'durationMin', 'genre', 'director', 'cast', 'synopsis',
]

// DBにはジャンルを "ホラー,謎" のようなカンマ区切りで保存している。
function splitGenres(value: string) {
  return [...new Set(value.split(',').map((genre) => genre.trim()).filter(Boolean))]
}

function valuesFromMovie(movie: AdminMovie): FormValues {
  return {
    title: movie.title,
    rating: movie.rating || 'G',
    screeningStartDate: movie.screeningStartDate,
    durationMin: String(movie.durationMin),
    genres: splitGenres(movie.genre),
    director: movie.director,
    cast: movie.cast.join('、'),
    synopsis: movie.synopsis,
    publication: movie.publication,
    status: movie.status,
  }
}

function toInput(values: FormValues, poster: File | null): MovieInput {
  return {
    title: values.title,
    rating: values.rating,
    screeningStartDate: values.screeningStartDate,
    durationMin: values.durationMin.trim() === '' ? Number.NaN : Number(values.durationMin),
    genre: values.genres.join(','),
    director: values.director,
    cast: values.cast.split(/[、,]/).map((name) => name.trim()).filter(Boolean),
    synopsis: values.synopsis,
    publication: values.publication,
    status: values.status,
    poster,
  }
}

type FieldProps = {
  id: string
  label: string
  error?: string
  hint?: ReactNode
  className?: string
  children: ReactNode
}

function Field({ id, label, error, hint, className = '', children }: FieldProps) {
  return (
    <div className={`admin-field ${error ? 'is-invalid' : ''} ${className}`}>
      <label className="admin-field__label" htmlFor={id}>
        {label}
      </label>
      {children}
      {error ? (
        <p className="admin-field__error" id={`${id}-error`}>
          {error}
        </p>
      ) : (
        hint && <p className="admin-field__hint" id={`${id}-hint`}>{hint}</p>
      )}
    </div>
  )
}

function describedBy(id: string, error?: string, hasHint = false) {
  if (error) return `${id}-error`
  return hasHint ? `${id}-hint` : undefined
}

type MovieFormPageProps = { mode: 'new' } | { mode: 'edit'; movieId: string }

export function MovieFormPage(props: MovieFormPageProps) {
  const isEdit = props.mode === 'edit'
  const movieId = props.mode === 'edit' ? props.movieId : ''
  const uid = useId()
  const fieldId = (name: string) => `${uid}-${name}`
  const formRef = useRef<HTMLFormElement | null>(null)
  const genreTriggerRef = useRef<HTMLButtonElement | null>(null)
  const restoreGenreFocusRef = useRef(false)

  const [loadState, setLoadState] = useState<'loading' | 'ready' | 'notFound' | 'error'>(isEdit ? 'loading' : 'ready')
  const [movie, setMovie] = useState<AdminMovie | null>(null)
  const [values, setValues] = useState<FormValues>(EMPTY_VALUES)
  const [poster, setPoster] = useState<File | null>(null)
  const [posterPreview, setPosterPreview] = useState('')
  const [dragging, setDragging] = useState(false)
  const [genreDialogOpen, setGenreDialogOpen] = useState(false)
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false)
  const [calendarOpen, setCalendarOpen] = useState(false)
  const [errors, setErrors] = useState<MovieFieldErrors>({})
  const [submitError, setSubmitError] = useState('')
  const [submitting, setSubmitting] = useState(false)

  useEffect(() => {
    if (!isEdit) return
    let active = true
    getMovie(movieId)
      .then((data) => {
        if (!active) return
        setMovie(data)
        setValues(valuesFromMovie(data))
        setLoadState('ready')
      })
      .catch((err) => {
        if (active) setLoadState(err instanceof AdminApiError && err.status === 404 ? 'notFound' : 'error')
      })
    return () => {
      active = false
    }
  }, [isEdit, movieId])

  useEffect(() => {
    if (!posterPreview) return
    return () => URL.revokeObjectURL(posterPreview)
  }, [posterPreview])

  // モーダルが画面から消えてから、開いたボタンにフォーカスを戻す。
  useEffect(() => {
    if (genreDialogOpen || !restoreGenreFocusRef.current) return
    restoreGenreFocusRef.current = false
    genreTriggerRef.current?.focus()
  }, [genreDialogOpen])

  const deletion = useMovieDeletion((deleted) => navigate('/admin/movies', { flash: `「${deleted.title}」を削除しました` }))

  const setValue = <K extends keyof FormValues>(key: K, value: FormValues[K]) => {
    setValues((prev) => ({ ...prev, [key]: value }))
    if (errors[key as keyof MovieInput]) setErrors((prev) => ({ ...prev, [key]: undefined }))
  }

  const selectPoster = (file: File | undefined) => {
    if (!file) return
    const posterError = validateMovieInput(toInput(values, file)).poster
    setErrors((prev) => ({ ...prev, poster: posterError }))
    if (posterError) return
    setPoster(file)
    setPosterPreview(URL.createObjectURL(file))
  }

  const onDrop = (event: DragEvent<HTMLLabelElement>) => {
    event.preventDefault()
    setDragging(false)
    selectPoster(event.dataTransfer.files[0])
  }

  const focusFirstError = (fieldErrors: MovieFieldErrors) => {
    const first = FIELD_ORDER.find((key) => fieldErrors[key])
    if (first) formRef.current?.querySelector<HTMLElement>(`[name="${first}"]`)?.focus()
  }

  const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const input = toInput(values, poster)
    const fieldErrors = validateMovieInput(input)
    setErrors(fieldErrors)
    setSubmitError('')
    if (Object.values(fieldErrors).some(Boolean)) {
      focusFirstError(fieldErrors)
      return
    }

    setSubmitting(true)
    try {
      const saved = isEdit ? await updateMovie(movieId, input) : await createMovie(input)
      navigate('/admin/movies', { flash: `「${saved.title}」を${isEdit ? '更新' : '登録'}しました` })
    } catch (err) {
      if (err instanceof AdminApiError) {
        setErrors(err.fieldErrors)
        setSubmitError(err.message)
        focusFirstError(err.fieldErrors)
      } else {
        setSubmitError('保存に失敗しました。時間をおいて再度お試しください。')
      }
      setSubmitting(false)
    }
  }

  const layoutProps = isEdit
    ? { active: 'movies' as const, eyebrow: 'ADMIN / MOVIES / EDIT', title: '映画を編集' }
    : { active: 'new' as const, eyebrow: 'ADMIN / MOVIES / NEW', title: '新規映画登録' }

  if (loadState !== 'ready') {
    return (
      <AdminLayout {...layoutProps}>
        <div className="admin-card admin-state" role={loadState === 'loading' ? 'status' : 'alert'}>
          {loadState === 'loading' && <p>読み込み中…</p>}
          {loadState === 'notFound' && <p>指定された映画が見つかりません。削除された可能性があります。</p>}
          {loadState === 'error' && <p>映画情報を読み込めませんでした。</p>}
          {loadState !== 'loading' && (
            <a className="admin-btn admin-btn--secondary" href="/admin/movies">
              映画一覧へ戻る
            </a>
          )}
        </div>
      </AdminLayout>
    )
  }

  const currentPosterUrl = posterPreview || movie?.posterUrl || ''
  const posterMeta = poster
    ? `${poster.name}（${formatFileSize(poster.size)}）`
    : movie?.posterUrl
      ? fileNameFromUrl(movie.posterUrl)
      : ''
  // 選択肢にない登録済みのジャンルも、選択中として表示する。
  const genreOptions = [...GENRE_OPTIONS, ...values.genres.filter((genre) => !GENRE_OPTIONS.includes(genre))]
  const closeGenreDialog = () => {
    setGenreDialogOpen(false)
    restoreGenreFocusRef.current = true
  }
  const applyGenres = (genres: string[]) => {
    setValue('genres', genres)
    if (errors.genre) setErrors((prev) => ({ ...prev, genre: undefined }))
    closeGenreDialog()
  }

  return (
    <AdminLayout {...layoutProps}>
      <form ref={formRef} className="admin-form" onSubmit={onSubmit} noValidate>
        {(submitError || deletion.error) && (
          <p className="admin-alert admin-alert--error" role="alert">
            {submitError || deletion.error}
          </p>
        )}

        <div className="admin-card admin-form__card">
          <div className="admin-form__side">
            <div className={`admin-field ${errors.poster ? 'is-invalid' : ''}`}>
              <span className="admin-field__label" id={fieldId('poster-label')}>
                ポスター画像
              </span>
              <input
                id={fieldId('poster')}
                name="poster"
                type="file"
                accept={POSTER_TYPES.join(',')}
                className="admin-visually-hidden"
                aria-labelledby={fieldId('poster-label')}
                aria-describedby={errors.poster ? `${fieldId('poster')}-error` : undefined}
                onChange={(event) => {
                  selectPoster(event.target.files?.[0])
                  event.target.value = ''
                }}
              />
              {currentPosterUrl ? (
                <div className="admin-poster-preview">
                  <img src={currentPosterUrl} alt={`${values.title || '映画'}のポスター`} />
                  <label className="admin-poster-preview__change" htmlFor={fieldId('poster')}>
                    画像を変更
                  </label>
                </div>
              ) : (
                <label
                  className={`admin-dropzone ${dragging ? 'is-dragging' : ''}`}
                  htmlFor={fieldId('poster')}
                  onDragOver={(event) => {
                    event.preventDefault()
                    setDragging(true)
                  }}
                  onDragLeave={() => setDragging(false)}
                  onDrop={onDrop}
                >
                  <span className="admin-dropzone__icon" aria-hidden="true">
                    ＋
                  </span>
                  <span className="admin-dropzone__title">画像をドラッグ＆ドロップ</span>
                  <span className="admin-dropzone__link">またはクリックして選択</span>
                  <span className="admin-dropzone__note">
                    JPG / PNG・5MBまで
                    <br />
                    推奨サイズ 600×840px
                  </span>
                </label>
              )}
              {errors.poster ? (
                <p className="admin-field__error" id={`${fieldId('poster')}-error`}>
                  {errors.poster}
                </p>
              ) : (
                <p className="admin-poster-meta">{posterMeta}</p>
              )}
            </div>

            <Field id={fieldId('status')} label="上映状態" error={errors.status} className="admin-form__status">
              <div className="admin-select">
                <select
                  id={fieldId('status')}
                  name="status"
                  value={values.status}
                  aria-invalid={Boolean(errors.status)}
                  aria-describedby={describedBy(fieldId('status'), errors.status)}
                  onChange={(event) => setValue('status', event.target.value as MovieStatus)}
                >
                  {STATUS_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </div>
            </Field>
          </div>

          <div className="admin-form__fields">
            <Field id={fieldId('publication')} label="サイト掲載" error={errors.publication}>
              <div className="admin-select">
                <select id={fieldId('publication')} value={values.publication}
                  onChange={event => setValue('publication', event.target.value as MovieInput['publication'])}>
                  <option value="draft">下書き</option>
                  <option value="published">公開</option>
                  <option value="hidden">非公開</option>
                </select>
              </div>
              <small>公開中の作品のみ掲載します。上映終了後は掲載と新規予約を停止します。</small>
            </Field>
            <Field id={fieldId('title')} label="タイトル" error={errors.title}>
              <input
                id={fieldId('title')}
                name="title"
                className="admin-input"
                value={values.title}
                placeholder="例：蒼の境界線"
                aria-invalid={Boolean(errors.title)}
                aria-describedby={describedBy(fieldId('title'), errors.title)}
                onChange={(event) => setValue('title', event.target.value)}
              />
            </Field>

            <div className="admin-form__row admin-form__row--3">
              <Field id={fieldId('rating')} label="年齢制限" error={errors.rating}>
                <div className="admin-select">
                  <select
                    id={fieldId('rating')}
                    name="rating"
                    value={values.rating}
                    aria-invalid={Boolean(errors.rating)}
                    aria-describedby={describedBy(fieldId('rating'), errors.rating)}
                    onChange={(event) => setValue('rating', event.target.value)}
                  >
                    {RATING_OPTIONS.map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                </div>
              </Field>
              <Field id={fieldId('date')} label="公開日" error={errors.screeningStartDate}>
                <button
                  id={fieldId('date')}
                  name="screeningStartDate"
                  type="button"
                  className="admin-input admin-input--mono movie-date-trigger"
                  aria-haspopup="dialog"
                  aria-expanded={calendarOpen}
                  aria-invalid={Boolean(errors.screeningStartDate)}
                  aria-describedby={describedBy(fieldId('date'), errors.screeningStartDate)}
                  onClick={() => setCalendarOpen(true)}
                >
                  <span className={values.screeningStartDate ? undefined : 'movie-date-trigger__placeholder'}>{values.screeningStartDate ? values.screeningStartDate.replaceAll('-', '/') : '日付を選択'}</span>
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M8 3v4M16 3v4M3 11h18" /></svg>
                </button>
              </Field>
              <Field id={fieldId('duration')} label="上映時間（分）" error={errors.durationMin}>
                <input
                  id={fieldId('duration')}
                  name="durationMin"
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={999}
                  className="admin-input admin-input--mono"
                  value={values.durationMin}
                  placeholder="例：115"
                  aria-invalid={Boolean(errors.durationMin)}
                  aria-describedby={describedBy(fieldId('duration'), errors.durationMin)}
                  onChange={(event) => setValue('durationMin', event.target.value)}
                />
              {isEdit && <small>変更すると今後の上映回の終了時刻も変わります。上映中・予約履歴あり・時間重複の場合は保存できません。</small>}
              </Field>
            </div>

            <div className="admin-form__row admin-form__row--2">
              <div className={`admin-field ${errors.genre ? 'is-invalid' : ''}`}>
                <span className="admin-field__label" id={fieldId('genre-label')}>
                  ジャンル
                </span>
                <button
                  ref={genreTriggerRef}
                  type="button"
                  name="genre"
                  className="admin-input admin-genre-trigger"
                  aria-labelledby={`${fieldId('genre-label')} ${fieldId('genre-value')}`}
                  aria-haspopup="dialog"
                  aria-describedby={errors.genre ? `${fieldId('genre')}-error` : undefined}
                  onClick={() => setGenreDialogOpen(true)}
                >
                  <span
                    id={fieldId('genre-value')}
                    className={`admin-genre-trigger__value ${values.genres.length ? '' : 'is-placeholder'}`}
                  >
                    {values.genres.length ? values.genres.join('、') : 'ジャンルを選ぶ'}
                  </span>
                  <span className="admin-genre-trigger__action" aria-hidden="true">
                    {values.genres.length ? '変更' : '選ぶ'}
                  </span>
                </button>
                {errors.genre && (
                  <p className="admin-field__error" id={`${fieldId('genre')}-error`}>
                    {errors.genre}
                  </p>
                )}
              </div>
              <Field id={fieldId('director')} label="監督" error={errors.director}>
                <input
                  id={fieldId('director')}
                  name="director"
                  className="admin-input"
                  value={values.director}
                  placeholder="例：山本 一郎"
                  onChange={(event) => setValue('director', event.target.value)}
                />
              </Field>
            </div>

            <Field id={fieldId('cast')} label="出演者" error={errors.cast} hint="複数の場合は「、」で区切って入力">
              <input
                id={fieldId('cast')}
                name="cast"
                className="admin-input"
                value={values.cast}
                placeholder="例：佐藤 花子、鈴木 健太"
                aria-describedby={describedBy(fieldId('cast'), errors.cast, true)}
                onChange={(event) => setValue('cast', event.target.value)}
              />
            </Field>

            <Field
              id={fieldId('synopsis')}
              label="あらすじ"
              error={errors.synopsis}
              hint={`${values.synopsis.length} / ${SYNOPSIS_MAX}文字`}
            >
              <textarea
                id={fieldId('synopsis')}
                name="synopsis"
                className="admin-input admin-textarea"
                value={values.synopsis}
                placeholder={`作品のあらすじを入力してください（${SYNOPSIS_MAX}文字以内）`}
                aria-invalid={Boolean(errors.synopsis)}
                aria-describedby={describedBy(fieldId('synopsis'), errors.synopsis, true)}
                onChange={(event) => setValue('synopsis', event.target.value)}
              />
            </Field>
          </div>
        </div>

        <div className={`admin-form__actions ${isEdit ? 'admin-form__actions--edit' : ''}`}>
          {isEdit && movie && (
            <div className="admin-form__meta">
              <button
                type="button"
                className="admin-text-danger"
                onClick={() => setDeleteDialogOpen(true)}
                disabled={Boolean(deletion.deletingId) || submitting}
              >
                {deletion.deletingId ? '削除中…' : 'この映画を削除'}
              </button>
              <p className="admin-form__updated">最終更新：{formatDateTime(movie.updatedAt)}</p>
            </div>
          )}
          <div className="admin-form__buttons">
            <a className="admin-btn admin-btn--secondary" href="/admin/movies">
              キャンセル
            </a>
            <button type="submit" className="admin-btn admin-btn--primary" disabled={submitting}>
              {submitting ? '保存中…' : isEdit ? '更新する' : '登録する'}
            </button>
          </div>
        </div>
      </form>

      {deleteDialogOpen && movie && (
        <MovieDeleteDialog
          movie={movie}
          busy={Boolean(deletion.deletingId)}
          onCancel={() => setDeleteDialogOpen(false)}
          onConfirm={() => void deletion.remove(movie).finally(() => setDeleteDialogOpen(false))}
        />
      )}
      {genreDialogOpen && (
        <GenreDialog options={genreOptions} selected={values.genres} onClose={closeGenreDialog} onApply={applyGenres} />
      )}
      {calendarOpen && <ScheduleWeekPicker selectionMode="day" dateLabel="公開日"
        startDate={isValidDate(values.screeningStartDate) ? values.screeningStartDate : todayJst()}
        onClose={() => setCalendarOpen(false)} onApply={(date) => { setValue('screeningStartDate', date); setCalendarOpen(false) }} />}
    </AdminLayout>
  )
}
