export type Publication = 'draft' | 'published' | 'hidden'
export type MovieStatus = 'now' | 'coming' | 'ended'

export type AdminMovie = {
  id: string
  title: string
  titleEn: string
  rating: string
  durationMin: number
  genre: string
  director: string
  cast: string[]
  synopsis: string
  posterUrl: string
  screeningStartDate: string
  publication: Publication
  status: MovieStatus
  updatedAt: string
}

export type MovieInput = {
  title: string
  rating: string
  screeningStartDate: string
  durationMin: number
  genre: string
  director: string
  cast: string[]
  synopsis: string
  publication: Publication
  status: MovieStatus
  poster: File | null
}

export type MovieFieldErrors = Partial<Record<keyof MovieInput, string>>
