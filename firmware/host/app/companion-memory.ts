const KINDS = ['tap', 'double', 'hold', 'stroke', 'pet'] as const
export type TouchKind = (typeof KINDS)[number]

function validGap(value: number): boolean {
  return Number.isInteger(value) && value >= 250 && value <= 1600
}

function validPattern(value: unknown): value is number[] {
  return Array.isArray(value) && value.length >= 2 && value.length <= 4 && value.every(validGap)
}

/** Save only gestures and relative intervals. No timestamps, identity or Pet rewards. */
export class TouchMemory {
  #history: TouchKind[] = []
  #carry = true
  #pattern: number[] = []
  #last: Partial<Record<TouchKind, number>> = {}
  #repeats = 0
  #dirty = 0
  readonly #write: (value: string) => void

  constructor(storage: { get(): unknown; set(value: string): void }) {
    this.#write = (value) => storage.set(value)
    try {
      const raw = storage.get()
      if (typeof raw !== 'string' || raw.length > 512) return
      const { history, pattern, carry } = JSON.parse(raw)
      this.#carry = carry !== false
      if (validPattern(pattern)) this.#pattern = pattern
      if (Array.isArray(history) && history.length <= 16 && history.every((kind) => KINDS.includes(kind)))
        this.#history = history
    } catch {
      // A damaged or unavailable preference must not disable ordinary touch play.
    }
  }

  get carry(): boolean {
    return this.#carry
  }

  setCarry(enabled: boolean): boolean {
    if (!this.#save(this.#history, this.#pattern, enabled)) return false
    this.#carry = enabled
    return true
  }

  get pattern(): readonly number[] {
    return this.#pattern
  }

  get favorite(): TouchKind | undefined {
    let best = 2
    let leader: TouchKind | undefined
    for (const kind of KINDS) {
      const count = this.#history.filter((entry) => entry === kind).length
      if (count > best) {
        best = count
        leader = kind
      } else if (count === best) leader = undefined
    }
    return leader
  }

  #eligible(kind: TouchKind, now: number): boolean {
    return now - (this.#last[kind] ?? -Infinity) >= 10000
  }

  special(kind: TouchKind, now: number): boolean {
    return this.#eligible(kind, now) && this.favorite === kind && this.#repeats % 3 === 0
  }

  /** Called only once a head gesture has actually obtained a response. */
  record(kind: TouchKind, now: number): void {
    if (!this.#eligible(kind, now)) return
    const previous = this.favorite
    this.#last[kind] = now
    this.#history.push(kind)
    if (this.#history.length > 16) this.#history.shift()
    if (this.favorite !== previous) this.#repeats = 0
    else if (previous === kind) this.#repeats++
    if (++this.#dirty % 3 === 0) this.flush()
  }

  reset(): boolean {
    if (!this.#save([], this.#pattern)) return false
    this.#history = []
    this.#last = {}
    this.#repeats = 0
    return true
  }

  teach(pattern: number[]): boolean {
    if (pattern.length && !validPattern(pattern)) return false
    if (!this.#save(this.#history, pattern)) return false
    this.#pattern = pattern.slice()
    return true
  }

  flush(): boolean {
    return this.#dirty === 0 || this.#save(this.#history, this.#pattern)
  }

  #save(history: TouchKind[], pattern: readonly number[], carry = this.#carry): boolean {
    try {
      this.#write(JSON.stringify({ history, pattern, carry }))
      this.#dirty = 0
      return true
    } catch {
      return false
    }
  }
}

/** Enroll a single rhythm from confirmed head taps, using press times. */
export class SignalRecorder {
  readonly beats: number
  readonly pattern: number[] = []
  #last: number | undefined
  #start: number

  constructor(beats: number, now: number) {
    this.beats = beats
    this.#start = now
  }

  get count(): number {
    return this.#last === undefined ? 0 : this.pattern.length + 1
  }

  expired(now: number): boolean {
    return now - this.#start > 12000 || (this.#last !== undefined && now - this.#last > 1950)
  }

  tap(at: number): 'waiting' | 'invalid' | 'done' {
    if (!Number.isFinite(at) || at < this.#start || this.expired(at)) return 'invalid'
    if (this.#last !== undefined) {
      // Browser monotonic clocks report fractional milliseconds.
      const gap = Math.round(at - this.#last)
      if (gap < 120) return 'waiting'
      if (!validGap(gap)) return 'invalid'
      this.pattern.push(gap)
    }
    this.#last = at
    return this.count === this.beats ? 'done' : 'waiting'
  }
}
