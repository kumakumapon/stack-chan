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

test('personality samples slowly, resolves ties and adapts as the last 24 samples change', () => {
  const state = storage()
  const memory = new TouchMemory(state)
  for (let i = 0; i < 6; i++) memory.record('stroke', i * 10000)
  assert.equal(memory.personality, 'balanced')
  memory.record('hold', 60000)
  assert.equal(memory.personality, 'sweet')
  assert.equal(memory.mood(239999), 'sweet')
  assert.equal(memory.mood(240000), 'balanced')
  for (let i = 3; i < 6; i++) memory.record('tap', i * 30000)
  assert.equal(memory.personality, 'balanced')
  assert.equal(memory.mood(150000), 'active')
  for (let i = 6; i < 30; i++) memory.learn('curious', i * 30000)
  memory.flush()
  const restored = new TouchMemory(state)
  assert.equal(restored.personality, 'curious')
  assert.equal(restored.mood(0), 'balanced')
  assert.equal(JSON.parse(state.get() ?? '{}').samples.length, 24)
  assert((state.get() ?? '').length <= 512)
})

test('rocking to sleep just after petting counts without rewarding repeated strokes', () => {
  const memory = new TouchMemory(storage())
  for (let i = 0; i < 3; i++) {
    memory.learn('sweet', i * 30000)
    memory.learn('sweet', i * 30000 + 1000)
    memory.learn('calm', i * 30000 + 5000)
  }
  assert.equal(memory.personality, 'balanced')
  assert.equal(memory.mood(66000), 'calm')
})

test('fixed personality pauses growth, reset preserves signal, favorite and carry preference', () => {
  const state = storage()
  const memory = new TouchMemory(state)
  for (let i = 0; i < 3; i++) memory.record('pet', i * 30000)
  assert(memory.teach([400, 500]))
  assert(memory.setCarry(false))
  assert(memory.configure('calm'))
  for (let i = 3; i < 8; i++) memory.learn('active', i * 30000)
  assert.equal(memory.mood(210000), 'active')
  assert.equal(memory.personality, 'calm')
  const restored = new TouchMemory(state)
  assert.equal(restored.personality, 'calm')
  assert(restored.configure('auto'))
  assert.equal(restored.personality, 'sweet')
  restored.learn('calm', 0)
  assert(restored.configure('forget'))
  assert.equal(restored.mood(1), 'balanced')
  const reset = new TouchMemory(state)
  assert.equal(reset.personality, 'balanced')
  assert.equal(reset.favorite, 'pet')
  assert.deepEqual(reset.pattern, [400, 500])
  assert.equal(reset.carry, false)
})

test('idle weighting respects the allowed list and temporary mood fades independently', () => {
  const memory = new TouchMemory(storage())
  const names = ['wink', 'doze'] as const
  assert.equal(memory.choose(names, 0, 0.6), 'doze')
  assert(memory.configure('active'))
  assert.equal(memory.choose(names, 0, 0.6), 'wink')
  memory.learn('calm', 10)
  assert.equal(memory.choose(names, 10, 0.6), 'doze')
  assert.equal(memory.choose(names, 180010, 0.6), 'wink')
  assert.equal(memory.choose(['sleepy-yawn'], 20, 0), 'sleepy-yawn')
  assert.equal(memory.choose(['sleepy-yawn'], 20, 0.999), 'sleepy-yawn')
})

test('invalid personality data and write errors leave existing memory usable', () => {
  const memory = new TouchMemory({
    get: () => JSON.stringify({ history: ['tap', 'tap', 'tap'], samples: ['bad', 'bad', 'bad'], mode: 'bad' }),
    set() {
      throw new Error('full')
    },
  })
  assert.equal(memory.favorite, 'tap')
  assert.equal(memory.personality, 'balanced')
  for (let i = 0; i < 3; i++) memory.learn('calm', i * 30000)
  assert(!memory.configure('active'))
  assert(!memory.configure('forget'))
  assert.equal(memory.personality, 'calm')
  assert.equal(memory.mood(60000), 'calm')
})
