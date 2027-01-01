import assert from 'node:assert/strict'
import test from 'node:test'
import { readWeatherSettings, weatherError, weatherReport } from './weather-model.js'

const now = Date.UTC(2026, 5, 4, 16, 3)
const sample = { region: 'tokyo', status: 'ok', fetchedAt: now, now, rain: 20, high: 25, low: 15 }

test('require explicit city and opt-in controls even on malformed preferences', () => {
  for (const saved of [undefined, 'broken', '{"region":"x","speak":true}', 'null'])
    assert.deepEqual(readWeatherSettings(saved), { region: '', triple: false, speak: false })
  const valid = { region: 'osaka', triple: true, speak: false }
  assert.deepEqual(readWeatherSettings(JSON.stringify(valid)), valid)
  assert.equal(readWeatherSettings('{"region":"tokyo","speak":"yes"}').speak, false)
})

test('show the original fetch time in Japan, even without a synced clock, and prioritize rain', () => {
  for (const [rain, low, high, expected] of [
    [40, 20, 31, 'rain'],
    [39, 20, 30, 'hot'],
    [20, 5, 20, 'cold'],
    [0, 6, 29, 'mild'],
  ] as const) {
    const result = weatherReport({ ...sample, rain, high, low, now: now + 120000 }, 'tokyo', 0)
    assert.equal(result.status, 'ok')
    assert.equal(result.time, '01:03')
    assert.equal(result.advice, expected)
  }
})

test('never infer weather from missing, stale, mismatched or invalid responses', () => {
  for (const patch of [{ fetchedAt: now - 600000 }, { status: 'stale' }]) {
    const result = weatherReport({ ...sample, ...patch }, 'tokyo', now)
    assert.equal(result.status, 'stale')
    assert(!('advice' in result))
  }
  assert.equal(weatherReport(sample, 'tokyo', now + 610000).status, 'stale')
  for (const patch of [
    { status: 'failed' },
    { region: 'osaka' },
    { fetchedAt: now + 1 },
    { low: 31 },
    { rain: null },
    { rain: 101 },
    { high: Number.NaN },
  ])
    assert.deepEqual(weatherReport({ ...sample, ...patch }, 'tokyo', now), { status: 'failed' })
  assert.equal(weatherError(new Error('Gateway connection failed')), 'offline')
  assert.equal(weatherError(new Error('Failed to fetch')), 'offline')
  assert.equal(weatherError(new Error('Gateway response 401')), 'gateway')
  assert.equal(weatherError(new Error('Gateway response 500')), 'failed')
})
