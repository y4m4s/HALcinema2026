import type { AdminMovie, MovieInput } from '../types'
import { idPath, request, type ApiId } from './client'

const BASE = '/api/admin/movies'

// 入力値は JSON の "data"、ポスター画像は "poster" として multipart で送る。
function toFormData(input: MovieInput) {
  const { poster, ...data } = input
  const form = new FormData()
  form.append('data', JSON.stringify(data))
  if (poster) form.append('poster', poster)
  return form
}

// GET /api/admin/movies
export function listMovies() {
  return request<AdminMovie[]>(BASE)
}

// GET /api/admin/movies/{id}
export function getMovie(id: ApiId) {
  return request<AdminMovie>(idPath(BASE, id))
}

// POST /api/admin/movies
export function createMovie(input: MovieInput) {
  return request<AdminMovie>(BASE, { method: 'POST', body: toFormData(input) })
}

// PUT /api/admin/movies/{id}
export function updateMovie(id: ApiId, input: MovieInput) {
  return request<AdminMovie>(idPath(BASE, id), { method: 'PUT', body: toFormData(input) })
}

// DELETE /api/admin/movies/{id}
export function deleteMovie(id: ApiId) {
  return request<void>(idPath(BASE, id), { method: 'DELETE' })
}
