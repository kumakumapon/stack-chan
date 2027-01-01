// Only a selected city centre is sent to Open-Meteo. Never forward device credentials.
const cities = new Map<string, [number, number]>([
  ['tokyo', [35.68, 139.76]],
  ['osaka', [34.69, 135.5]],
  ['sapporo', [43.06, 141.35]],
  ['sendai', [38.27, 140.87]],
  ['niigata', [37.92, 139.04]],
  ['kanazawa', [36.56, 136.66]],
  ['nagoya', [35.18, 136.91]],
  ['kyoto', [35.01, 135.77]],
  ['hiroshima', [34.39, 132.46]],
  ['takamatsu', [34.34, 134.05]],
  ['fukuoka', [33.59, 130.4]],
  ['naha', [26.21, 127.68]],
])

type Forecast = { status: 'ok'; rain: number; high: number; low: number } | { status: 'stale' | 'failed' }
type Reading = Forecast & { fetchedAt: number }
const hour = 3600000

function summarize(data: unknown, now: number): Forecast {
  const hourly = (data as { hourly?: Record<string, unknown> } | null)?.hourly
  if (!hourly) return { status: 'failed' }
  const { time, precipitation_probability: rain, temperature_2m: temp } = hourly
  if (!Array.isArray(time) || !Array.isArray(rain) || !Array.isArray(temp) || !time.length || time.length > 48)
    return { status: 'failed' }
  if (time.length !== rain.length || time.length !== temp.length) return { status: 'failed' }
  for (let i = 0; i < time.length; i++) {
    if (!Number.isSafeInteger(time[i]) || time[i] % 3600 || (i && time[i] !== time[i - 1] + 3600))
      return { status: 'failed' }
  }
  // Precipitation probability refers to the preceding hour. Skip elapsed hours.
  const first = (Math.floor(now / hour) + 1) * 3600
  const start = time.indexOf(first)
  if (time[time.length - 1] < first + 7200) return { status: 'stale' }
  if (start < 0) return { status: 'failed' }
  const chances = rain.slice(start, start + 3)
  const degrees = temp.slice(start, start + 3)
  if (
    chances.some((v) => !Number.isFinite(v) || v < 0 || v > 100) ||
    degrees.some((v) => !Number.isFinite(v) || v < -90 || v > 65)
  )
    return { status: 'failed' }
  return {
    status: 'ok',
    rain: Math.round(Math.max(...chances)),
    high: Math.round(Math.max(...degrees)),
    low: Math.round(Math.min(...degrees)),
  }
}

export function createWeather(now: () => number, request: typeof fetch = fetch) {
  const cache = new Map<string, Reading>()
  const pending = new Map<string, Promise<Reading>>()

  async function read(latitude: number, longitude: number): Promise<Reading> {
    const url = new URL('https://api.open-meteo.com/v1/forecast')
    url.search = new URLSearchParams({
      latitude: String(latitude),
      longitude: String(longitude),
      hourly: 'precipitation_probability,temperature_2m',
      forecast_hours: '5',
      timeformat: 'unixtime',
    }).toString()
    try {
      const response = await request(url, { redirect: 'error', signal: AbortSignal.timeout(5000) })
      if (!response.ok) throw new Error('Forecast unavailable')
      const data: unknown = await response.json()
      const fetchedAt = now()
      return { ...summarize(data, fetchedAt), fetchedAt }
    } catch {
      return { status: 'failed', fetchedAt: now() }
    }
  }

  return async (region: unknown) => {
    if (typeof region !== 'string') throw new Error('invalid')
    const city = cities.get(region)
    if (!city) throw new Error('invalid')
    const saved = cache.get(region)
    const time = now()
    const ttl = saved?.status === 'ok' ? 600000 : 60000
    if (
      saved &&
      time >= saved.fetchedAt &&
      time - saved.fetchedAt < ttl &&
      Math.floor(saved.fetchedAt / hour) === Math.floor(time / hour)
    )
      return { ...saved, region, now: time }
    let job = pending.get(region)
    if (!job) {
      job = read(...city).finally(() => pending.delete(region))
      pending.set(region, job)
    }
    const result = await job
    cache.set(region, result)
    return { ...result, region, now: now() }
  }
}
