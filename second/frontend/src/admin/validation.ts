import {
  DURATION_MAX,
  POSTER_MAX_BYTES,
  POSTER_TYPES,
  RATING_OPTIONS,
  STATUS_OPTIONS,
  SYNOPSIS_MAX,
  TITLE_MAX,
} from './constants'
import type { MovieFieldErrors, MovieInput } from './types'

// サーバー側でも同じ内容を検証する。ここは入力中の案内用。
export function validateMovieInput(input: MovieInput): MovieFieldErrors {
  const errors: MovieFieldErrors = {}

  if (!input.title.trim()) errors.title = 'タイトルを入力してください'
  else if (input.title.trim().length > TITLE_MAX) errors.title = `タイトルは${TITLE_MAX}文字以内で入力してください`

  if (!input.screeningStartDate) errors.screeningStartDate = '公開日を入力してください'

  if (!Number.isInteger(input.durationMin) || input.durationMin < 1 || input.durationMin > DURATION_MAX) {
    errors.durationMin = `1〜${DURATION_MAX}の整数で入力してください`
  }

  if (!RATING_OPTIONS.some((option) => option.value === input.rating)) errors.rating = '年齢制限を選択してください'
  if (!STATUS_OPTIONS.some((option) => option.value === input.status)) errors.status = '状態を選択してください'

  if (input.synopsis.length > SYNOPSIS_MAX) errors.synopsis = `あらすじは${SYNOPSIS_MAX}文字以内で入力してください`

  if (input.poster) {
    if (!POSTER_TYPES.includes(input.poster.type)) errors.poster = 'JPGまたはPNGの画像を選択してください'
    else if (input.poster.size > POSTER_MAX_BYTES) errors.poster = '画像は5MB以下にしてください'
  }

  return errors
}
