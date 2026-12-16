import type { MovieStatus } from './types'

export const ADMIN_SCREEN_NAMES = {
  movies: '映画情報一覧',
  schedules: 'スケジュール管理',
  scheduleNew: 'スケジュール登録画面',
  scheduleEdit: 'スケジュール編集画面',
  reservations: '座席予約管理',
  tickets: 'チケット発券管理',
  admissions: '入場管理',
} as const

export const STATUS_OPTIONS: { value: MovieStatus; label: string; en: string }[] = [
  { value: 'now', label: '上映中', en: 'NOW SHOWING' },
  { value: 'coming', label: '公開予定', en: 'COMING SOON' },
  { value: 'ended', label: '公開終了', en: 'ENDED' },
]

export const STATUS_LABELS: Record<MovieStatus, string> = {
  now: '上映中',
  coming: '公開予定',
  ended: '公開終了',
}

export const RATING_OPTIONS = [
  { value: 'G', label: 'G（全年齢）' },
  { value: 'PG12', label: 'PG12' },
  { value: 'R15+', label: 'R15+' },
  { value: 'R18+', label: 'R18+' },
]

export const GENRE_OPTIONS = [
  'ドラマ',
  'スリラー',
  'ホラー',
  '謎',
  '犯罪',
  'サスペンス',
  'アクション',
  'コメディ',
  'SF',
  'ラブストーリー',
  'アニメ',
]

export const TITLE_MAX = 100
export const SYNOPSIS_MAX = 400
export const DURATION_MAX = 999
export const POSTER_MAX_BYTES = 5 * 1024 * 1024
export const POSTER_TYPES = ['image/jpeg', 'image/png']
export const PAGE_SIZE = 6
