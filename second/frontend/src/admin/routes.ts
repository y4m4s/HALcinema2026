export type AdminRoute =
  | { name: 'dashboard' }
  | { name: 'movies' }
  | { name: 'movieNew' }
  | { name: 'movieEdit'; movieId: string }
  | { name: 'schedules' }
  | { name: 'scheduleNew' }
  | { name: 'scheduleEdit'; scheduleId: string }
  | { name: 'sales' }
  | { name: 'reservations' }
  | { name: 'tickets' }
  | { name: 'admissions' }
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
  if (path === '/admin/schedules') return { name: 'schedules' }
  if (path === '/admin/schedules/new') return { name: 'scheduleNew' }
  const scheduleEdit = path.match(/^\/admin\/schedules\/(\d+)\/edit$/)
  if (scheduleEdit) return { name: 'scheduleEdit', scheduleId: scheduleEdit[1] }
  if (path === '/admin/sales') return { name: 'sales' }
  if (path === '/admin/reservations') return { name: 'reservations' }
  if (path === '/admin/admissions') return { name: 'admissions' }
  if (path === '/admin/tickets') return { name: 'tickets' }
  return { name: 'notFound' }
}
