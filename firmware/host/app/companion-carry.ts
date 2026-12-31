type Acceleration = { x: number; y: number; z: number }
type CarryEvent = 'lift' | 'sleep' | 'land'

/** Infer handling, not absolute height. Never release the head lock on missing samples. */
export class CarryState {
  onLift?: () => void
  /** Release the optional camera follower before a higher-priority motion takes the head. */
  stopTracking?: () => void
  held = false
  sleeping = false
  #ready = false
  #last = -Infinity
  #since: number | undefined
  #side = 0
  #candidate = 0
  #changed = 0
  #turns = 0

  reset(): void {
    this.held = false
    this.#ready = false
    this.#last = -Infinity
    this.#since = undefined
    this.wake()
  }

  wake(): void {
    this.sleeping = false
    this.#turns = this.#candidate = this.#side = 0
  }

  update(a: Acceleration | undefined, now: number): CarryEvent | undefined {
    if (!Number.isFinite(now) || now <= this.#last) return
    const gap = now - this.#last
    this.#last = now
    const magnitude = a ? Math.sqrt(a.x * a.x + a.y * a.y + a.z * a.z) : 0
    // The simulator reports g, while BMI270 drivers can report m/s².
    const steady = Math.abs(magnitude - 1) < 0.18 || Math.abs(magnitude / 9.80665 - 1) < 0.18
    if (gap > 350 || !steady || !a || a.y / magnitude < 0.78) {
      this.#since = undefined
      this.#turns = this.#candidate = this.#side = 0
      if (!this.held && (gap > 350 || !a || a.y / magnitude < 0.78)) this.#ready = false
      if (!steady || !a || a.y / magnitude < 0.78) return
    }
    // Pitch can come from our own nod or rub. Only a sustained lateral lean
    // can represent pickup, and the neck need not be centered on set-down.
    const lateral = a.x / magnitude
    const upright = a.y / magnitude > 0.9 && Math.abs(lateral) < 0.14
    if (!this.held && !this.#ready) {
      if (!upright) this.#since = undefined
      else this.#since ??= now
      if (this.#since !== undefined && now - this.#since >= 500) {
        this.#ready = true
        this.#since = undefined
      }
      return
    }
    if (!this.held) {
      const lean = Math.abs(lateral) >= 0.3 ? Math.sign(lateral) : 0
      if (!lean || lean !== this.#candidate) this.#since = undefined
      if (lean) this.#since ??= now
      this.#candidate = lean
      if (this.#since !== undefined && now - this.#since >= 700) {
        this.#since = undefined
        this.held = true
        this.#side = lean
        this.#changed = now
        return 'lift'
      }
      return
    }
    if (!upright) this.#since = undefined
    else this.#since ??= now
    if (this.#since !== undefined && now - this.#since >= 2000) {
      this.reset()
      return 'land'
    }
    if (this.sleeping) return
    if (now - this.#changed > 1800) this.#turns = 0
    const side = Math.abs(lateral) >= 0.25 ? Math.sign(lateral) : 0
    // Require two samples on the new side. A single spike cannot count as a rock.
    if (side && this.#candidate === side && side !== this.#side) {
      const elapsed = now - this.#changed
      this.#turns = this.#side && elapsed >= 400 && elapsed <= 1800 ? this.#turns + 1 : 0
      this.#side = side
      this.#changed = now
      if (this.#turns >= 4) {
        this.sleeping = true
        return 'sleep'
      }
    }
    this.#candidate = side
  }
}

// One state per robot, shared by Companion, the face renderer and the motion stage.
let states: WeakMap<object, CarryState> | undefined

export function carryState(robot: object): CarryState {
  states ??= new WeakMap()
  let state = states.get(robot)
  if (!state) {
    state = new CarryState()
    states.set(robot, state)
  }
  return state
}
