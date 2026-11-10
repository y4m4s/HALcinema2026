import assert from 'node:assert/strict'
import test from 'node:test'
import { hasOverlap, jstParts, scheduleWeek, weekFromDate, rangeLabel, scheduleEnd, validateScheduleInput } from '../src/admin/schedule-rules.ts'
import { matchAdminRoute } from '../src/admin/routes.ts'

test('管理画面の上映スケジュール3ルートを解決する', () => {
  assert.deepEqual(matchAdminRoute('/admin/schedules'), { name: 'schedules' })
  assert.deepEqual(matchAdminRoute('/admin/schedules/new'), { name: 'scheduleNew' })
  assert.deepEqual(matchAdminRoute('/admin/schedules/123/edit/'), { name: 'scheduleEdit', scheduleId: '123' })
  assert.equal(matchAdminRoute('/admin/schedules/no/edit').name, 'notFound')
  assert.equal(matchAdminRoute('/admin/movies/M001/edit').name, 'movieEdit')
})

test('JSTで日付をまたぐ終了時刻を自動計算する', () => {
  const end = scheduleEnd('2099-11-20', '23:30', 96)
  assert.deepEqual(jstParts(end), { date: '2099-11-21', time: '01:06' })
  assert.deepEqual(jstParts('2099-11-20T16:06:00Z'), { date: '2099-11-21', time: '01:06' })
  assert.equal(scheduleEnd('', '', 0), '')
})

const screening = { id: 1, screenId: 'SCR001', startAt: '2099-11-20T23:30:00+09:00', endAt: '2099-11-21T01:06:00+09:00', status: 'draft' }
test('カレンダーで選んだ日から7日間のタブと表示期間が一致する', () => {
  assert.equal(weekFromDate('2026-12-29')[0].date, '2026-12-29')
  assert.equal(weekFromDate('2026-12-29')[6].date, '2027-01-04')
  assert.equal(rangeLabel('2026-12-29'), '2026/12/29 〜 2027/01/04')
  assert.equal(rangeLabel('2028-02-27'), '2028/02/27 〜 2028/03/04')
})
test('日付ボタンは日本時間の今日から7日間となり、月末・年末も連続する', () => {
  const week = scheduleWeek(new Date('2026-12-30T15:00:00Z'))
  assert.equal(week.length, 7)
  assert.deepEqual(week[0], { date: '2026-12-31', label: '12/31（木）' })
  assert.deepEqual(week[1], { date: '2027-01-01', label: '1/1（金）' })
  assert.equal(week[6].date, '2027-01-06')
  assert.equal(scheduleWeek(new Date('2026-12-30T14:59:59Z'))[0].date, '2026-12-30')
})
test('準備時間15分の境界・前後・別スクリーン・自己除外・中止', () => {
  const conflict = (start, end, screen = 'SCR001', items = [screening], exclude) => hasOverlap(start, end, screen, items, 15, exclude)
  assert.equal(conflict('2099-11-21T01:20:00+09:00', '2099-11-21T03:00:00+09:00'), true)
  assert.equal(conflict('2099-11-21T01:21:00+09:00', '2099-11-21T03:00:00+09:00'), false)
  assert.equal(conflict('2099-11-20T22:00:00+09:00', '2099-11-20T23:16:00+09:00'), true)
  assert.equal(conflict('2099-11-20T22:00:00+09:00', '2099-11-20T23:15:00+09:00'), false)
  assert.equal(conflict(screening.startAt, screening.endAt, 'SCR002'), false)
  assert.equal(conflict(screening.startAt, screening.endAt, 'SCR001', [screening], 1), false)
  assert.equal(conflict(screening.startAt, screening.endAt, 'SCR001', [{ ...screening, status: 'cancelled' }]), false)
})

test('必須項目・時刻・公開状態・備考を検証する', () => {
  const valid = { movieId: 'M001', screenId: 'SCR001', date: '2099-11-20', startTime: '13:00', status: 'draft', notes: '' }
  assert.deepEqual(validateScheduleInput(valid), {})
  const errors = validateScheduleInput({ ...valid, movieId: '', screenId: '', date: '', startTime: '25:00', status: 'ended', notes: 'あ'.repeat(1001) })
  assert.equal(Object.keys(errors).length, 6)
  assert.ok(validateScheduleInput({ ...valid, date: '2099-02-30' }).date)
})
