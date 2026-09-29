import { mockMovies } from './mockMovies'
import type { AdminMovie, MovieFieldErrors, MovieInput } from './types'

export class AdminApiError extends Error {
  readonly fieldErrors: MovieFieldErrors
  readonly status: number

  constructor(message: string, status = 0, fieldErrors: MovieFieldErrors = {}) {
    super(message)
    this.status = status
    this.fieldErrors = fieldErrors
  }
}

// API接続前は、メモリ上の仮データで読み書きする。
let movies = mockMovies.map((movie) => ({ ...movie }))
let nextId = 200

const wait = () => new Promise((resolve) => setTimeout(resolve, 300))

function toMovie(id: string, input: MovieInput, base?: AdminMovie): AdminMovie {
  return {
    id,
    title: input.title.trim(),
    titleEn: base?.titleEn ?? '',
    rating: input.rating,
    durationMin: input.durationMin,
    genre: input.genre,
    director: input.director.trim(),
    cast: input.cast,
    synopsis: input.synopsis,
    posterUrl: input.poster ? URL.createObjectURL(input.poster) : (base?.posterUrl ?? ''),
    screeningStartDate: input.screeningStartDate,
    status: input.status,
    updatedAt: new Date().toISOString(),
  }
}

export async function listMovies(): Promise<AdminMovie[]> {
  await wait()
  return [...movies]
}

export async function getMovie(id: string): Promise<AdminMovie> {
  await wait()
  const movie = movies.find((item) => item.id === id)
  if (!movie) throw new AdminApiError('映画が見つかりません', 404)
  return movie
}

export async function createMovie(input: MovieInput): Promise<AdminMovie> {
  await wait()
  const movie = toMovie(`M${nextId++}`, input)
  movies = [movie, ...movies]
  return movie
}

export async function updateMovie(id: string, input: MovieInput): Promise<AdminMovie> {
  await wait()
  const base = movies.find((item) => item.id === id)
  if (!base) throw new AdminApiError('映画が見つかりません', 404)
  const movie = toMovie(id, input, base)
  movies = movies.map((item) => (item.id === id ? movie : item))
  return movie
}

export async function deleteMovie(id: string): Promise<void> {
  await wait()
  movies = movies.filter((item) => item.id !== id)
}
