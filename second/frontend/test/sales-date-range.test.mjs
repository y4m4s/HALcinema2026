import assert from 'node:assert/strict'
import test from 'node:test'
import { parseDateInput, dateRangeError, addMonths, monthsBetween, monthEnd, monthRange, recentMonths, monthRangeError, toMonthRange } from '../src/admin/pages/sales/dateRange.ts'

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

test('月の計算は年またぎ・うるう年の末日を扱える', () => {
  assert.equal(addMonths('2026-01', -1), '2025-12')
  assert.equal(addMonths('2026-12', -11), '2026-01')
  assert.equal(monthsBetween('2025-12', '2026-11'), 12)
  assert.equal(monthEnd('2028-02'), '2028-02-29')
  assert.equal(monthEnd('2026-02'), '2026-02-28')
  assert.equal(monthEnd('2026-12'), '2026-12-31')
})

test('月単位の期間は開始月の1日から、終了月の末日（今月なら今日）まで', () => {
  assert.deepEqual(monthRange('2026-09', '2026-11', '2026-12-09'), { from: '2026-09-01', to: '2026-11-30' })
  assert.deepEqual(monthRange('2026-10', '2026-12', '2026-12-09'), { from: '2026-10-01', to: '2026-12-09' })
})

test('月別のプリセットは今月を含む直近nか月', () => {
  assert.deepEqual(recentMonths(1, '2026-12-09'), { from: '2026-12-01', to: '2026-12-09' })
  assert.deepEqual(recentMonths(3, '2026-12-09'), { from: '2026-10-01', to: '2026-12-09' })
  assert.deepEqual(recentMonths(6, '2026-12-09'), { from: '2026-07-01', to: '2026-12-09' })
  assert.deepEqual(recentMonths(12, '2026-01-15'), { from: '2025-02-01', to: '2026-01-15' })
})

test('月単位の期間は12か月以内で、どの12か月も366日の上限に収まる', () => {
  assert.equal(monthRangeError('2026-01', '2026-12'), '')
  assert.match(monthRangeError('2026-12', '2026-01'), /開始月以降/)
  assert.match(monthRangeError('2025-12', '2026-12'), /12か月以内/)
  // うるう年の12か月（2028/1/1〜2028/12/31）でも366日以内
  const { from, to } = monthRange('2028-01', '2028-12', '2029-06-01')
  assert.equal(dateRangeError(from, to), '')
})

test('日付の期間を月単位にそろえ、12か月を超えるときは null を返す', () => {
  assert.deepEqual(toMonthRange('2026-11-10', '2026-11-20', '2026-12-09'), { from: '2026-11-01', to: '2026-11-30' })
  assert.deepEqual(toMonthRange('2026-01-15', '2026-12-09', '2026-12-09'), { from: '2026-01-01', to: '2026-12-09' })
  assert.equal(toMonthRange('2025-12-31', '2026-12-01', '2026-12-09'), null)
})
