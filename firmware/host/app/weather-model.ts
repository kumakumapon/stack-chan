// Fixed city IDs only. An empty selection never implies a default location.
export const regions = [
  'tokyo',
  'osaka',
  'sapporo',
  'sendai',
  'niigata',
  'kanazawa',
  'nagoya',
  'kyoto',
  'hiroshima',
  'takamatsu',
  'fukuoka',
  'naha',
]

export type WeatherSettings = { region: string; triple: boolean; speak: boolean }

export function readWeatherSettings(raw: unknown): WeatherSettings {
  if (typeof raw === 'string') {
    try {
      const saved = JSON.parse(raw)
      if (regions.includes(saved?.region))
        return { region: saved.region, triple: saved.triple === true, speak: saved.speak === true }
    } catch {
      // Corrupt preferences require explicit selection again.
    }
  }
  return { region: '', triple: false, speak: false }
}

type Report =
  | { status: 'failed' }
  | { status: 'stale'; time: string }
  | { status: 'ok'; time: string; rain: number; low: number; high: number; advice: 'rain' | 'hot' | 'cold' | 'mild' }

export function weatherReport(raw: unknown, region: string, clock: number): Report {
  const failed = { status: 'failed' } as const
  if (!raw || typeof raw !== 'object' || !regions.includes(region)) return failed
  const data = raw as Record<string, unknown>
  const { fetchedAt, now, rain, low, high } = data
  if (data.region !== region || (data.status !== 'ok' && data.status !== 'stale')) return failed
  const valid = (value: unknown, min: number, max: number): value is number =>
    typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max
  // Use Gateway time even before the device has obtained its first SNTP sync.
  const epoch = 1672722071000
  if (!valid(now, epoch, 4102444800000) || !valid(fetchedAt, epoch, now)) return failed
  const minutes = (Math.floor(fetchedAt / 60000) + 540) % 1440
  const two = (n: number) => (n < 10 ? '0' : '') + n
  const time = `${two(Math.floor(minutes / 60))}:${two(minutes % 60)}`
  if (data.status === 'stale' || now - fetchedAt >= 600000 || (clock >= epoch && Math.abs(clock - now) > 600000))
    return { status: 'stale', time }
  if (!valid(rain, 0, 100) || !valid(low, -90, 65) || !valid(high, low, 65)) return failed
  const advice = rain >= 40 ? 'rain' : high >= 30 ? 'hot' : low <= 5 ? 'cold' : 'mild'
  return { status: 'ok', time, rain, low, high, advice }
}

export function weatherError(error: unknown) {
  const message = error instanceof Error ? error.message : ''
  if (message.startsWith('Configure Gateway') || message.startsWith('Use a LAN') || message === 'Gateway response 401')
    return 'gateway'
  if (/offline|connection failed|timeout|failed to fetch|networkerror|load failed|aborted/i.test(message))
    return 'offline'
  return 'failed'
}
