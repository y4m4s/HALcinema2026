import assert from 'node:assert/strict'
import test from 'node:test'
import { parseDateInput, dateRangeError, lastTwelveMonths } from '../src/admin/pages/sales/dateRange.ts'

test('売上の日付入力は数字8桁・区切り文字・全角数字を受け付ける', () => {
  for (const input of ['20261103', '2026/11/03', '2026-11-3', '２０２６１１０３', ' 2026/11/3 ']) {
    assert.equal(parseDateInput(input), '2026-11-03')
  }
  assert.equal(parseDateInput('2028/2/29'), '2028-02-29')
  for (const input of ['', '202611', '2026/2/29', '2026/11/31', '2026/13/1', 'abc']) assert.equal(parseDateInput(input), null)
})

test('売上の期間入力は日付・前後関係・366日上限を検証する', () => {
  assert.equal(dateRangeError('20261101', '20261231'), '')
  assert.equal(dateRangeError('20280101', '20281231'), '')
  assert.match(dateRangeError('20261201', '20261101'), /終了日以降|開始日以降/)
  assert.match(dateRangeError('20280101', '20290101'), /366日/)
  assert.match(dateRangeError('20261131', '20261231'), /開始日/)
  assert.match(dateRangeError('20261101', ''), /終了日/)
})

test('月別推移は終了日を含む直近12か月を集計する', () => {
  assert.deepEqual(lastTwelveMonths('2026-12-09'), { from: '2026-01-01', to: '2026-12-09' })
  assert.deepEqual(lastTwelveMonths('2026-11-30'), { from: '2025-12-01', to: '2026-11-30' })
  assert.deepEqual(lastTwelveMonths('2026-01-31'), { from: '2025-02-01', to: '2026-01-31' })
  // うるう年の12か月（2028/1/1〜2028/12/31）でも366日の上限内に収まる
  const { from, to } = lastTwelveMonths('2028-12-31')
  assert.equal(dateRangeError(from, to), '')
})
