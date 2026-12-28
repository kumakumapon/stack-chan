const KINDS = ['tap', 'double', 'hold', 'stroke', 'pet'] as const
export type TouchKind = (typeof KINDS)[number]

const traits = ['sweet', 'active', 'calm', 'curious'] as const
type Trait = (typeof traits)[number]

function isTrait(value: unknown): value is Trait {
  return traits.some((entry) => entry === value)
}

// Both histories require three observations and a unique leader.
function favorite<T extends string>(choices: readonly T[], history: T[]): T | undefined {
  let best = 2
  let leader: T | undefined
  for (const kind of choices) {
    let count = 0
    for (const entry of history) if (entry === kind) count++
    if (count > best) {
      best = count
      leader = kind
    } else if (count === best) leader = undefined
  }
  return leader
}

function likes(trait: string, name: string): boolean {
  switch (trait) {
    case 'sweet':
      return name === 'shy' || name === 'relieved' || name === 'listening'
    case 'active':
      return name === 'yes' || name === 'wink' || name === 'stretch'
    case 'calm':
      return name === 'doze' || name === 'sleepy-yawn' || name === 'relieved'
    case 'curious':
      return name === 'curious' || name === 'look-around' || name === 'thinking'
    default:
      return false
  }
}

function validGap(value: number): boolean {
  return Number.isInteger(value) && value >= 250 && value <= 1600
}

function validPattern(value: unknown): value is number[] {
  return Array.isArray(value) && value.length >= 2 && value.length <= 4 && value.every(validGap)
}

/** Save only gestures, relative intervals and personality preferences. No timestamps, identity or Pet rewards. */
export class TouchMemory {
  #history: TouchKind[] = []
  #traits: Trait[] = []
  #mode: Trait | 'auto' = 'auto'
  #recent: Trait | undefined
  #until = 0
  #next: number[] = []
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
      const { history, pattern, carry, samples, mode } = JSON.parse(raw)
      if (isTrait(mode)) this.#mode = mode
      if (Array.isArray(samples) && samples.length <= 24 && samples.every(isTrait)) this.#traits = samples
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
    return favorite(KINDS, this.#history)
  }

  get personality(): string {
    return this.#mode === 'auto' ? (favorite(traits, this.#traits) ?? 'balanced') : this.#mode
  }

  mood(now: number): string {
    return now < this.#until && this.#recent ? this.#recent : 'balanced'
  }

  configure(value: string): boolean {
    const reset = value === 'forget'
    const mode = reset ? 'auto' : value
    if (mode !== 'auto' && !isTrait(mode)) return false
    const samples = reset ? [] : this.#traits
    if (!this.#save(this.#history, this.#pattern, this.#carry, samples, mode)) return false
    this.#mode = mode
    this.#traits = samples
    if (reset) {
      this.#recent = undefined
      this.#next = []
    }
    return true
  }

  learn(trait: Trait, now: number, touch = false): void {
    this.#recent = trait
    this.#until = now + 180000
    // Throttle each trait independently so a recent pet does not mask soothing.
    const index = traits.indexOf(trait)
    if (this.#mode === 'auto' && now >= (this.#next[index] ?? 0)) {
      this.#next[index] = now + 30000
      this.#traits.push(trait)
      if (this.#traits.length > 24) this.#traits.shift()
    } else if (!touch) return
    // A touch also changes the favorite history. Batch both in a single write.
    if (++this.#dirty % 3 === 0) this.flush()
  }

  choose<T extends string>(names: readonly T[], now: number, random: number): T {
    const personality = this.personality
    const mood = this.mood(now)
    const weight = (name: T) => 1 + (likes(personality, name) ? 2 : 0) + (likes(mood, name) ? 3 : 0)
    let total = 0
    for (const name of names) total += weight(name)
    let pick = random * total
    for (const name of names) {
      pick -= weight(name)
      if (pick < 0) return name
    }
    return names[names.length - 1]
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
    this.learn(kind === 'tap' || kind === 'double' ? 'active' : 'sweet', now, true)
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

  #save(
    history: TouchKind[],
    pattern: readonly number[],
    carry = this.#carry,
    samples = this.#traits,
    mode = this.#mode,
  ): boolean {
    try {
      this.#write(JSON.stringify({ history, pattern, carry, samples, mode }))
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
