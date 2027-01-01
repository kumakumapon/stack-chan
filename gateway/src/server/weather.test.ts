import assert from 'node:assert/strict'
import test from 'node:test'
import { createWeather } from './weather.ts'

const hour = 3600000
const base = Date.UTC(2026, 5, 1, 10)
const hourly = {
  time: [0, 1, 2, 3, 4].map((i) => (base + i * hour) / 1000),
  precipitation_probability: [100, 15, 60, 40, 90],
  temperature_2m: [-10, 17.2, 22.6, 21, 35],
}

test('only a known city is sent upstream, coalesce reads and expire the selected forecast', async () => {
  let clock = base + 10000
  const urls: string[] = []
  const forecast = createWeather(
    () => clock,
    async (url, options) => {
      urls.push(String(url))
      assert.equal(options?.redirect, 'error')
      assert.ok(options?.signal)
      assert.equal(options?.headers, undefined)
      return Response.json({ hourly })
    },
  )
  await assert.rejects(forecast('http://localhost'), /invalid/)
  assert.equal(urls.length, 0)
  const [one, two] = await Promise.all([forecast('tokyo'), forecast('tokyo')])
  assert.deepEqual(one, { status: 'ok', low: 17, high: 23, rain: 60, region: 'tokyo', fetchedAt: clock, now: clock })
  assert.deepEqual(one, two)
  assert.equal(new URL(String(urls[0])).origin, 'https://api.open-meteo.com')
  clock += 500000
  assert.equal((await forecast('tokyo')).fetchedAt, one.fetchedAt)
  assert.equal(urls.length, 1)
  await forecast('osaka')
  assert.notEqual(urls[0], urls[1])
  clock += 100000
  assert.equal((await forecast('tokyo')).fetchedAt, clock)
  clock = base + hour - 1000
  await forecast('tokyo')
  clock += 2000
  const next = await forecast('tokyo')
  assert.equal(next.status === 'ok' && next.rain, 90)
  assert.equal(urls.length, 5)
})

test('old forecast, malformed or missing data and provider outages never yield advice', async () => {
  const old = createWeather(
    () => base + 5 * hour,
    async () => Response.json({ hourly }),
  )
  assert.equal((await old('tokyo')).status, 'stale')
  for (const bad of [
    null,
    { ...hourly, temperature_2m: [0, null, 0, 0, 0] },
    { ...hourly, precipitation_probability: [0, 101, 0, 0, 0] },
    { ...hourly, time: [1, 2, 3, 4, 5] },
  ]) {
    const forecast = createWeather(
      () => base,
      async () => Response.json({ hourly: bad }),
    )
    assert.equal((await forecast('tokyo')).status, 'failed')
  }
  let now = base
  const offline = createWeather(
    () => now,
    async () => {
      if (now === base) return Response.json({ hourly })
      throw new Error('network down')
    },
  )
  assert.equal((await offline('tokyo')).status, 'ok')
  now += 610000
  const result = await offline('tokyo')
  assert.equal(result.status, 'failed')
  assert.equal('rain' in result, false)
})

test('briefly cache provider failures and retry only on a subsequent request', async () => {
  let clock = base
  let requests = 0
  const forecast = createWeather(
    () => clock,
    async () => {
      requests++
      return requests === 1 ? new Response(null, { status: 503 }) : Response.json({ hourly })
    },
  )
  assert.equal((await forecast('tokyo')).status, 'failed')
  clock += 59000
  assert.equal((await forecast('tokyo')).status, 'failed')
  assert.equal(requests, 1)
  clock += 1000
  assert.equal((await forecast('tokyo')).status, 'ok')
  assert.equal(requests, 2)
})
