import type { RobotCamera } from '../modules/camera/camera.js'

export type FaceDetector = {
  locate(pixels: ArrayBuffer, work: ArrayBuffer, bigEndian: boolean): number
}

type Controls = {
  camera: RobotCamera
  detector: FaceDetector
  format: 'rgb565le' | 'rgb565be'
  ready: (greeting: boolean) => boolean
  read: () => Promise<{ y: number; p: number } | undefined>
  torque: (on: boolean) => Promise<void>
  move: (yaw: number, pitch: number) => Promise<void>
  greet: () => { cancel(): boolean } | undefined
  finish: (failed: boolean) => void
}

function step(angle: number, offset: number, limit: number) {
  if (Math.abs(offset) < 0.16) return angle
  const delta = Math.max(-0.03, Math.min(0.03, offset * 0.07))
  return Math.max(-limit, Math.min(limit, angle + delta))
}

/** One explicitly started session. No images, names or history survive it. */
export class FaceFollow {
  readonly #controls: Controls
  // xsmcGetBufferWritable accepts raw buffers or byte views, not Uint32Array.
  readonly #work = new ArrayBuffer(97 * 73 * 4)
  #yaw = 0
  #pitch = 0
  #x = 0
  #y = 0
  #hits = 0
  #missing = 0
  #seen = false
  #away = false
  #absentSince: number | undefined
  #next = 0
  #started = false
  #busy = false
  #ended = false
  #powered = false
  #greeting: { cancel(): boolean } | undefined
  readonly #options: { width: number; height: number; imageType: Controls['format']; liveOnly: boolean }

  constructor(controls: Controls) {
    this.#controls = controls
    this.#options = { width: 160, height: 120, imageType: controls.format, liveOnly: true }
  }

  async start() {
    try {
      await this.#controls.camera.start(this.#options)
      if (!this.#ended) this.#started = true
    } catch {
      this.stop(true)
    }
  }

  stop(failed = false) {
    if (this.#ended) return
    this.#ended = true
    this.#greeting?.cancel()
    if (this.#powered) void this.#controls.torque(false).catch(() => undefined)
    void this.#release(failed)
  }

  async #release(failed: boolean) {
    try {
      await this.#controls.camera.stop()
    } catch {
      failed = true
    }
    this.#controls.finish(failed)
  }

  #ready() {
    return !this.#ended && this.#controls.ready(!!this.#greeting)
  }

  async tick(now: number) {
    if (!this.#ready()) return this.stop()
    if (!this.#started || this.#busy) return
    this.#busy = true
    try {
      if (now >= this.#next) {
        this.#next = now + 400
        const frame = await this.#controls.camera.capture(this.#options)
        if (!frame) {
          this.#hits = 0
          if (++this.#missing >= 5) this.stop(true)
          return
        }
        try {
          if (!this.#ready()) return this.stop()
          if (frame.width !== 160 || frame.height !== 120 || !frame.imageType.startsWith('rgb565'))
            throw new Error('Unexpected camera format')
          this.#missing = 0
          const hit = this.#controls.detector.locate(frame.buffer, this.#work, frame.imageType === 'rgb565be')
          this.#observe(hit - 1, now)
        } finally {
          frame.close?.()
        }
      }
      if (this.#hits < 3 || !this.#ready()) return
      if (!this.#powered) {
        if (Math.abs(this.#x) < 0.16 && Math.abs(this.#y) < 0.16) return
        // The cached pose may predate the last session or a manual adjustment.
        const rotation = await this.#controls.read()
        if (!this.#ready()) return this.stop()
        if (!rotation || !Number.isFinite(rotation.y + rotation.p)) return this.stop(true)
        if (Math.abs(rotation.y) > 0.44 || Math.abs(rotation.p) > 0.21) return this.stop(true)
        this.#yaw = rotation.y
        this.#pitch = rotation.p
      }
      // The CoreS3 driver has a fixed nonzero goal time. Limit the target
      // increment itself to 0.03 rad per tick, even on a large image error.
      const yaw = step(this.#yaw, -this.#x, 0.44)
      const pitch = step(this.#pitch, this.#y, 0.21)
      if (yaw === this.#yaw && pitch === this.#pitch) return
      if (!this.#powered) {
        this.#powered = true
        await this.#controls.torque(true)
        if (!this.#ready()) return this.stop()
      }
      this.#yaw = yaw
      this.#pitch = pitch
      await this.#controls.move(yaw, pitch)
    } catch {
      this.stop(true)
    } finally {
      this.#busy = false
    }
  }

  #observe(position: number, now: number) {
    if (position < 0) {
      this.#hits = 0
      this.#absentSince ??= now
      if (this.#seen && now - this.#absentSince >= 10000) this.#away = true
      return
    }
    const x = ((position % 160) - 80) / 80
    const y = (Math.floor(position / 160) - 60) / 60
    if (Math.abs(x - this.#x) > 0.55 || Math.abs(y - this.#y) > 0.55) this.#hits = 0
    const gain = this.#hits ? 0.45 : 1
    this.#x += gain * (x - this.#x)
    this.#y += gain * (y - this.#y)
    if (++this.#hits < 3) return
    this.#absentSince = undefined
    this.#seen = true
    if (this.#away) {
      this.#away = false
      this.#greeting = this.#controls.greet()
    }
  }
}
