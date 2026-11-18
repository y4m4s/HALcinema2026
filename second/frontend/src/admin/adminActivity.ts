export type AdminExpiry = { idleExpiresAt: number; expiresAt: number }

type ActivityDependencies = {
  now: () => number
  schedule: (callback: () => void, delay: number) => () => void
  sendActivity: () => Promise<AdminExpiry | null>
  checkSession: () => Promise<AdminExpiry | null>
  onExpired: () => void
}

// Polling never calls activity(). Only trusted browser input does so.
export function createAdminActivityTracker(initial: AdminExpiry, deps: ActivityDependencies) {
  let expiry = initial
  let cancelTimer = () => {}
  let stopped = false
  let checking = false
  let sending = false
  let lastSentAt = -Infinity
  const deadline = () => Math.min(expiry.idleExpiresAt, expiry.expiresAt)

  function stop() { stopped = true; cancelTimer() }
  function expire() { if (!stopped) { stop(); deps.onExpired() } }
  function arm() {
    cancelTimer()
    if (!stopped) cancelTimer = deps.schedule(() => { void checkExpiry() }, Math.max(0, deadline() - deps.now()))
  }
  async function checkExpiry() {
    if (stopped || checking) return
    if (deps.now() < deadline()) { arm(); return }
    checking = true
    try {
      // Another tab may have extended the session; checking does not extend it.
      const result = await deps.checkSession()
      if (stopped) return
      if (!result || Math.min(result.idleExpiresAt, result.expiresAt) <= deps.now()) { expire(); return }
      expiry = result; arm()
    } catch { expire() }
    finally { checking = false }
  }
  async function activity() {
    if (stopped) return
    if (deps.now() >= deadline()) { await checkExpiry(); return }
    if (sending || deps.now() - lastSentAt < 60_000) return
    sending = true
    lastSentAt = deps.now()
    try {
      const result = await deps.sendActivity()
      if (stopped) return
      if (!result) { expire(); return }
      expiry = result; arm()
    } catch { lastSentAt = -Infinity } // Retry on the next actual input.
    finally { sending = false }
  }
  arm()
  return { activity, checkExpiry, stop }
}
