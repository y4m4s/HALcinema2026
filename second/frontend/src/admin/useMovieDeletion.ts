import { useState } from 'react'
import { AdminApiError } from './api/client'
import { deleteMovie } from './api/movies'
import type { AdminMovie } from './types'

// 削除処理。確認は呼び出し側で MovieDeleteDialog を表示してから行う。
export function useMovieDeletion(onDeleted: (movie: AdminMovie) => void) {
  const [deletingId, setDeletingId] = useState('')
  const [error, setError] = useState('')

  const remove = async (movie: AdminMovie) => {
    if (deletingId) return
    setDeletingId(movie.id)
    setError('')
    try {
      await deleteMovie(movie.id)
      onDeleted(movie)
    } catch (err) {
      setError(err instanceof AdminApiError ? err.message : '削除に失敗しました。時間をおいて再度お試しください。')
    } finally {
      setDeletingId('')
    }
  }

  return { deletingId, error, remove }
}
