import test from 'node:test'
import assert from 'node:assert/strict'
import { getMovieStatus, isMoviePlayingOn, screeningsOn } from '../src/page-scripts/movie-data.js'

test('管理者の上映状態と日別の上映枠を使用する', () => {
  const movie = {
    status: 'coming', screeningStartDate: '2000-01-01',
    screenSchedules: [
      { screen: 1, slots: [
        { date: '2099-11-20', start: '13:00', end: '14:45' },
        { date: '2099-11-21', start: '13:00', end: '15:00' },
      ] },
      { screen: 2, slots: [{ date: '2099-11-21', start: '15:30' }] },
    ],
  }
  assert.equal(getMovieStatus(movie), 'coming')
  assert.equal(isMoviePlayingOn(movie, '2099-11-22'), false)
  const day = screeningsOn(movie, '2099-11-20')
  assert.equal(day.length, 1)
  assert.deepEqual(day[0].slots, [movie.screenSchedules[0].slots[0]])
  assert.equal(screeningsOn(movie, '2099-11-21').length, 2)
})
