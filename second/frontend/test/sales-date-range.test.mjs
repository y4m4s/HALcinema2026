import assert from 'node:assert/strict'
import test from 'node:test'
import { parseDateInput, dateRangeError } from '../src/admin/pages/sales/dateRange.ts'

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
