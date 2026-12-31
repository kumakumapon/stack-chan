/** Mono PCM16 at 16 kHz. Retain only onset times and strengths, never audio. */
export class Claps {
  readonly beats: { at: number; strong: boolean }[] = []
  readonly #threshold: number
  #time = 0
  #start = 0
  #peak = 0
  #quiet = 0
  #sum = 0
  #count = 0
  #low = -1

  constructor(sensitivity: string) {
    this.#threshold = sensitivity === 'high' ? 700 : sensitivity === 'low' ? 3200 : 1500
  }

  get done(): boolean {
    const n = this.beats.length
    return n === 4 || (n > 0 && this.#time - this.beats[n - 1].at >= 900 && !this.#peak)
  }

  push(bytes: Uint8Array): void {
    if (this.done) return
    for (let i = 0; i < bytes.length; i++) {
      if (this.#low < 0) {
        this.#low = bytes[i]
        continue
      }
      const sample = this.#low | (bytes[i] << 8)
      this.#low = -1
      this.#sum += Math.abs(sample >= 32768 ? sample - 65536 : sample)
      if (++this.#count < 160) continue
      this.#window(this.#sum / 160)
      this.#count = 0
      this.#sum = 0
      if (this.done) return
    }
  }

  // Use 10 ms windows on the sample clock, independent of callback jitter.
  #window(level: number): void {
    this.#time += 10
    if (this.#time <= 200) return
    if (!this.#peak) {
      if (level < this.#threshold) return
      this.#start = this.#time
    }
    this.#peak = Math.max(this.#peak, level)
    this.#quiet = level < this.#threshold / 2 ? this.#quiet + 10 : 0
    if (this.#quiet < 40) return
    const previous = this.beats[this.beats.length - 1]
    if (this.#time - this.#start <= 180 && (!previous || this.#start - previous.at >= 180)) {
      this.beats.push({ at: this.#start, strong: this.#peak >= this.#threshold * 2 })
    }
    this.#peak = 0
    this.#quiet = 0
  }
}
