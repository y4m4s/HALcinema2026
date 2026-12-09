import assert from 'node:assert/strict'
import test from 'node:test'
import { niceTicks } from '../src/admin/pages/dashboard/chartScale.ts'

test('縦軸の目盛りは最大値を含むきりのよい刻みになる', () => {
  assert.deepEqual(niceTicks(61100), [0, 20000, 40000, 60000, 80000])
  assert.deepEqual(niceTicks(80000), [0, 20000, 40000, 60000, 80000])
  assert.deepEqual(niceTicks(9000), [0, 2500, 5000, 7500, 10000])
  assert.deepEqual(niceTicks(1), [0, 1])
  assert.deepEqual(niceTicks(31862000), [0, 10000000, 20000000, 30000000, 40000000])
})

test('売上が0のときは目盛りを0だけにする', () => {
  assert.deepEqual(niceTicks(0), [0])
})

test('目盛りの最大値は常に最大値以上', () => {
  for (const max of [7, 99, 1234, 55555, 61100, 398100, 1000000]) {
    const ticks = niceTicks(max)
    assert.ok(ticks.at(-1) >= max, `${max} -> ${ticks}`)
    assert.ok(ticks.length >= 3 && ticks.length <= 6, `${max} -> ${ticks.length}`)
  }
})
