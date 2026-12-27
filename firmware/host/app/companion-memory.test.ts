import assert from 'node:assert/strict'
import test from 'node:test'
import { SignalRecorder, TouchMemory } from './companion-memory.js'

function storage() {
  const writes: string[] = []
  return {
    writes,
    get: () => writes.at(-1),
    set: (value: string) => {
      writes.push(value)
    },
  }
}

test('bounded history ignores bursts, ties have no favorite, and new habits replace old ones', () => {
  const state = storage()
  const memory = new TouchMemory(state)
  for (let i = 0; i < 100; i++) memory.record('pet', i * 90)
  assert.equal(memory.favorite, undefined)
  assert.equal(state.writes.length, 0)
  memory.record('pet', 10000)
  memory.record('pet', 20000)
  assert.equal(new TouchMemory(state).favorite, 'pet')
  assert.equal(state.writes.length, 1)
  assert.equal(memory.special('pet', 20001), false)
  for (let i = 0; i < 3; i++) memory.record('stroke', 21000 + i * 10000)
  assert.equal(memory.favorite, undefined)
  for (let i = 0; i < 20; i++) memory.record('hold', 60000 + i * 10000)
  assert.equal(memory.favorite, 'hold')
  memory.flush()
  const saved = JSON.parse(state.get() ?? '{}')
  assert.deepEqual(saved.history, Array(16).fill('hold'))
})

test('preferences and the signal survive restart and can be forgotten separately', () => {
  const state = storage()
  const memory = new TouchMemory(state)
  for (let i = 0; i < 3; i++) memory.record('double', i * 11000)
  assert(memory.teach([500, 1100]))
  const restored = new TouchMemory(state)
  assert.equal(restored.favorite, 'double')
  assert.deepEqual(restored.pattern, [500, 1100])
  assert(restored.reset())
  assert.equal(new TouchMemory(state).favorite, undefined)
  assert.deepEqual(new TouchMemory(state).pattern, [500, 1100])
  assert(restored.teach([300, 900, 400, 600]))
  assert(restored.teach([]))
  assert.deepEqual(new TouchMemory(state).pattern, [])
})

test('bad storage or a rejected replacement cannot install invalid rhythms or destroy a working signal', () => {
  const state = storage()
  state.set('{')
  assert.equal(new TouchMemory(state).favorite, undefined)
  state.set(JSON.stringify({ history: ['x', 'x', 'x'], pattern: [0, 9000] }))
  assert.deepEqual(new TouchMemory(state).pattern, [])
  assert.equal(new TouchMemory(state).favorite, undefined)
  const good = new TouchMemory(state)
  assert(good.teach([400, 900]))
  for (const gaps of [[300], [200, 500], [500, 1700], [500, NaN], Array(5).fill(600)]) assert(!good.teach(gaps))
  const failing = new TouchMemory({
    get: state.get,
    set() {
      throw new Error('full')
    },
  })
  assert(!failing.teach([600, 600]))
  assert(!failing.teach([]))
  assert.deepEqual(failing.pattern, [400, 900])
})

test('enrollment measures three to five taps, filters bounce and expires abandoned attempts', () => {
  for (const beats of [3, 4, 5]) {
    const input = new SignalRecorder(beats, 200)
    assert.equal(input.tap(450), 'waiting')
    assert.equal(input.tap(480), 'waiting')
    for (let i = 1; i < beats; i++) {
      assert.equal(input.tap(450 + i * 500), i === beats - 1 ? 'done' : 'waiting')
    }
    assert.deepEqual(input.pattern, Array(beats - 1).fill(500))
  }
  const browser = new SignalRecorder(3, 0)
  browser.tap(250.2)
  browser.tap(850.6)
  assert.equal(browser.tap(1750.4), 'done')
  assert.deepEqual(browser.pattern, [600, 900])
  const partial = new SignalRecorder(3, 0)
  assert(partial.expired(13000))
  partial.tap(500)
  assert.equal(partial.tap(650), 'invalid')
  assert(partial.expired(2600))
})

test('the carry switch survives restarts and is independent of learned touches and signals', () => {
  const state = storage()
  const memory = new TouchMemory(state)
  assert(memory.carry)
  assert(memory.setCarry(false))
  assert(memory.teach([400, 600]))
  memory.record('tap', 0)
  assert(memory.reset())
  const restored = new TouchMemory(state)
  assert(!restored.carry)
  assert.deepEqual(restored.pattern, [400, 600])
  assert(restored.setCarry(true))
  assert(new TouchMemory(state).carry)
})
