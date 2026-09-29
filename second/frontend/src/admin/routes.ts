export type AdminRoute =
  | { name: 'dashboard' }
  | { name: 'movies' }
  | { name: 'movieNew' }
  | { name: 'movieEdit'; movieId: string }
  | { name: 'notFound' }

export function isAdminPath(pathname: string) {
  return pathname === '/admin' || pathname.startsWith('/admin/')
}

export function matchAdminRoute(pathname: string): AdminRoute {
  const path = pathname.replace(/\/+$/, '') || '/'
  if (path === '/admin') return { name: 'dashboard' }
  if (path === '/admin/movies') return { name: 'movies' }
  if (path === '/admin/movies/new') return { name: 'movieNew' }
  const edit = path.match(/^\/admin\/movies\/([^/]+)\/edit$/)
  if (edit) return { name: 'movieEdit', movieId: decodeURIComponent(edit[1]) }
  return { name: 'notFound' }
}
