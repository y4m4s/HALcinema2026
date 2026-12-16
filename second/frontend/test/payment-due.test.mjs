import assert from 'node:assert/strict'
import test from 'node:test'
import { formatPaymentDue } from '../src/components/booking/utils.ts'

test('支払期限は日本時間で表示する', () => {
  assert.equal(formatPaymentDue('2026-12-16T02:15:40Z'), '12月16日 11:15')
})

test('支払期限の日付は日本時間の0時で切り替わる', () => {
  assert.equal(formatPaymentDue('2026-12-31T15:05:00Z'), '1月1日 00:05')
})

test('支払期限がない予約では空文字を返す', () => {
  assert.equal(formatPaymentDue(''), '')
  assert.equal(formatPaymentDue(undefined), '')
  assert.equal(formatPaymentDue('不正な値'), '')
})
