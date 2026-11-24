import assert from 'node:assert/strict'
import test from 'node:test'
import { createAdminActivityTracker } from '../src/admin/adminActivity.ts'

const MINUTE = 60_000

function setup({ checkSession, sendActivity } = {}) {
  let now = 0
  let sends = 0, checks = 0, expired = 0
  const timers = new Map()
  const absolute = 8 * 60 * MINUTE
  const tracker = createAdminActivityTracker({ idleExpiresAt: 30 * MINUTE, expiresAt: absolute }, {
    now: () => now,
    schedule: (callback, delay) => {
      const key = Symbol()
      timers.set(key, { callback, at: now + delay })
      return () => timers.delete(key)
    },
    sendActivity: async () => {
      sends++
      return sendActivity ? sendActivity() : { idleExpiresAt: now + 30 * MINUTE, expiresAt: absolute }
    },
    checkSession: async () => { checks++; return checkSession ? checkSession(now) : null },
    onExpired: () => expired++,
  })
  return {
    tracker,
    stats: () => ({ sends, checks, expired, timers: timers.size }),
    advance: async (ms) => {
      now += ms
      for (const [key, item] of [...timers]) {
        if (item.at <= now) { timers.delete(key); item.callback() }
      }
      // Allow the timer's asynchronous session check to complete.
      for (let i = 0; i < 5; i++) await Promise.resolve()
    },
  }
}

test('操作しなければ30分後に認証を再確認し、期限切れを通知する', async () => {
  const state = setup()
  await state.advance(29 * MINUTE)
  assert.deepEqual(state.stats(), { sends: 0, checks: 0, expired: 0, timers: 1 })
  await state.advance(MINUTE)
  assert.deepEqual(state.stats(), { sends: 0, checks: 1, expired: 1, timers: 0 })
})

test('実際の操作で期限を延長し、連続操作の通知は1分に1回へ制限する', async () => {
  const state = setup()
  await state.tracker.activity()
  for (let i = 0; i < 20; i++) await state.tracker.activity()
  assert.equal(state.stats().sends, 1)
  await state.advance(20 * MINUTE)
  await state.tracker.activity()
  await state.advance(15 * MINUTE)
  assert.equal(state.stats().expired, 0)
  assert.equal(state.stats().sends, 2)
  await state.advance(15 * MINUTE)
  assert.equal(state.stats().expired, 1)
})

test('他タブの操作で延長済みなら、現在の期限を読み直して表示を維持する', async () => {
  const state = setup({ checkSession: async (now) => ({ idleExpiresAt: now + 20 * MINUTE, expiresAt: 8 * 60 * MINUTE }) })
  await state.advance(30 * MINUTE)
  assert.deepEqual(state.stats(), { sends: 0, checks: 1, expired: 0, timers: 1 })
  state.tracker.stop()
})

test('操作を継続しても8時間の絶対期限を超えられない', async () => {
  const state = setup()
  for (let i = 1; i < 24; i++) {
    await state.advance(20 * MINUTE)
    await state.tracker.activity()
  }
  assert.equal(state.stats().expired, 0)
  await state.advance(20 * MINUTE)
  assert.equal(state.stats().expired, 1)
  await state.tracker.activity()
  assert.equal(state.stats().sends, 23)
})

test('PC復帰で期限を過ぎていた場合、操作通知で復活させず期限を確認する', async () => {
  const state = setup()
  await state.advance(31 * MINUTE)
  await state.tracker.activity()
  assert.equal(state.stats().sends, 0)
  assert.equal(state.stats().expired, 1)
})

test('停止後は送信中のレスポンスが戻ってもタイマーを作り直さない', async () => {
  let respond
  const state = setup({ sendActivity: () => new Promise(resolve => { respond = resolve }) })
  const pending = state.tracker.activity()
  state.tracker.stop()
  respond({ idleExpiresAt: 30 * MINUTE, expiresAt: 8 * 60 * MINUTE })
  await pending
  await state.advance(60 * MINUTE)
  assert.deepEqual(state.stats(), { sends: 1, checks: 0, expired: 0, timers: 0 })
})
