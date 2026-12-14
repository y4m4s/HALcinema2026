import type { AdminMovie } from '../admin/types'
export * from './data'

type Slot = { movieId: number, screen: number, date: string, start: string, end: string, status: string }
type Catalog = { movies: AdminMovie[], slots: Slot[], today: string }

export function buildCatalog({ movies, slots, today }: Catalog) {
  const days = new Set<string>()
  const base = Date.parse(today + 'T00:00:00Z')
  for (let i = 0; i < 7; i++) days.add(new Date(base + i * 86400000).toISOString().slice(0, 10))
  const byMovie = new Map<number, Map<number, Slot[]>>()
  for (const slot of slots) {
    days.add(slot.date)
    const screens = byMovie.get(slot.movieId) ?? new Map<number, Slot[]>()
    const times = screens.get(slot.screen) ?? []
    times.push(slot)
    screens.set(slot.screen, times)
    byMovie.set(slot.movieId, screens)
  }
  const films = movies.map(movie => {
    const id = Number(movie.id.replace(/^M/, ''))
    const screens = byMovie.get(id) ?? new Map<number, Slot[]>()
    return {
      ...movie, id, image: movie.posterUrl, duration: movie.durationMin,
      genre: movie.genre.split(',').filter(Boolean),
      screens: [...screens.keys()],
      screenSchedules: Array.from(screens, ([screen, slots]) => ({ screen, slots })),
    }
  })
  return { films, dates: [...days].sort(), today }
}

export let MOVIES: ReturnType<typeof buildCatalog>['films'] = []
export let DATES: string[] = []
export let TODAY_DATE = ''

export async function loadCatalog(signal: AbortSignal) {
  const response = await fetch('/api/catalog', { signal, cache: 'no-store' })
  if (!response.ok) throw new Error('Catalog unavailable')
  const catalog = buildCatalog(await response.json())
  if (signal.aborted) return
  MOVIES = catalog.films
  DATES = catalog.dates
  TODAY_DATE = catalog.today
}
