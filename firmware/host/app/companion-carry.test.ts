import assert from 'node:assert/strict'
import test from 'node:test'
import { CarryState } from './companion-carry.js'

function harness(gravity = 1) {
  const state = new CarryState()
  const events: string[] = []
  let now = 0
  const hold = (x: number, samples: number, scale = gravity) => {
    const y = Math.sqrt(1 - x * x)
    for (let i = 0; i < samples; i++) {
      const event = state.update({ x: x * scale, y: y * scale, z: 0 }, now)
      if (event) events.push(event)
      now += 100
    }
  }
  return { state, events, hold }
}

test('a stationary tilt at boot, a single jolt, a fall and shaking never establish a cuddle', () => {
  const { state, events, hold } = harness()
  hold(0.4, 30)
  hold(0, 10)
  hold(0.4, 3)
  hold(0, 10)
  hold(1, 20)
  hold(0, 10)
  for (let i = 0; i < 20; i++) hold(0.4, 1, i % 2 ? 2.6 : -0.6)
  assert.equal(state.held, false)
  assert.deepEqual(events, [])
})

test('both g and SI readings produce one lift, sleep and landing with hysteresis', () => {
  for (const scale of [1, 9.80665]) {
    const { state, events, hold } = harness(scale)
    hold(0, 10)
    hold(0.4, 12)
    assert(state.held)
    for (const x of [-0.4, 0.4, -0.4, 0.4]) {
      hold(0, 2)
      hold(x, 6)
    }
    assert(state.sleeping)
    hold(0, 12)
    assert(state.held)
    hold(0, 20)
    assert(!state.sleeping && !state.held)
    assert.deepEqual(events, ['lift', 'sleep', 'land'])
  }
})

test('fast changes, spikes and isolated turns cannot accumulate sleep, and waking keeps the head still', () => {
  const { state, hold } = harness()
  hold(0, 8)
  hold(0.4, 12)
  for (let i = 0; i < 12; i++) hold(i % 2 ? 0.4 : -0.4, 2)
  for (let i = 0; i < 5; i++) {
    hold(-0.4, 1)
    hold(0.4, 7)
  }
  for (const side of [-0.4, 0.4, -0.4, 0.4]) hold(side, 25)
  assert(!state.sleeping)
  hold(-0.4, 8)
  for (const side of [0.4, -0.4, 0.4, -0.4]) hold(side, 8)
  assert(state.sleeping)
  state.wake()
  assert(!state.sleeping && state.held)
  state.reset()
  assert(!state.held)
})

test('stale and missing measurements cannot finish a pickup or let go of a held neck', () => {
  const { state, hold } = harness()
  hold(0, 10)
  hold(0.4, 4)
  state.update(undefined, 1400)
  hold(0.4, 6)
  assert(!state.held)
  hold(0, 10)
  hold(0.4, 10)
  hold(0, 10)
  state.update({ x: 0, y: 1, z: 0 }, 9000)
  state.update({ x: 0, y: 1, z: 0 }, 8000)
  state.update({ x: 0, y: NaN, z: 0 }, 9200)
  assert(state.held)
})

test('a sustained nod from the robot itself and a rapid side-to-side shake are not pickups', () => {
  const { state, hold } = harness()
  hold(0, 10)
  for (let i = 0; i < 30; i++) hold(i % 2 ? -0.4 : 0.4, 1)
  assert(!state.held)
  for (let t = 4000; t < 9000; t += 100) {
    state.update({ x: 0, y: Math.cos(Math.PI / 9), z: Math.sin(Math.PI / 9) }, t)
  }
  assert(!state.held)
})
