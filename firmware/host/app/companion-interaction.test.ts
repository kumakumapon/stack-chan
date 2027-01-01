import assert from 'node:assert/strict'
import test from 'node:test'
import type { TouchPanelInputEvent } from '../modules/input/input-event.js'
import type { ReactionName } from '../modules/reaction/reaction-types.js'
import { CompanionInteraction } from './companion-interaction.js'
import { TouchMemory } from './companion-memory.js'

function harness(memory?: TouchMemory, more?: () => void, triple?: () => boolean) {
  let now = 0
  let available = true
  let intensity = 0.25
  let active: ReactionName | null = null
  let token = 0
  let cancellations = 0
  const played: { name: ReactionName; intensity: number | undefined }[] = []
  const timers = new Set<{ at: number; callback(): void }>()
  const interaction = new CompanionInteraction({
    memory,
    more,
    triple,
    now: () => now,
    available: () => available,
    intensity: () => intensity,
    trace: () => {},
    timer: {
      set(callback, delay) {
        const handle = { at: now + delay, callback }
        timers.add(handle)
        return handle
      },
      clear(handle) {
        timers.delete(handle as { at: number; callback(): void })
      },
    },
    reaction: {
      status: () => ({ active, startedAt: active ? now : null }),
      playOwned(name, options) {
        if (active) return { ok: false, error: 'busy' }
        active = name
        const owner = ++token
        played.push({ name, intensity: options?.intensity })
        return {
          ok: true,
          cancel() {
            if (!active || token !== owner) return false
            active = null
            cancellations++
            return true
          },
        }
      },
    },
  })
  const advance = (delay: number) => {
    const target = now + delay
    for (;;) {
      const due = [...timers].filter((timer) => timer.at <= target).sort((a, b) => a.at - b.at)[0]
      if (!due) break
      now = due.at
      timers.delete(due)
      due.callback()
    }
    now = target
  }
  const send = (gesture: TouchPanelInputEvent['gesture'], tap = false) =>
    interaction.touch({
      gesture,
      ticks: now,
      ...(tap ? { tap: { durationMs: 100, maxMovement: 0, position: 0 } } : {}),
    })
  const tap = () => {
    send('press')
    advance(100)
    send('release', true)
  }
  return {
    interaction,
    advance,
    send,
    tap,
    played,
    timers,
    names: () => played.map((p) => p.name),
    busy: () => {
      available = false
    },
    free: () => {
      available = true
    },
    quiet: () => {
      intensity = 0
    },
    finish: () => {
      active = null
    },
    userReaction(name: ReactionName) {
      active = name
      token++
    },
    active: () => active,
    cancellations: () => cancellations,
  }
}

test('a short head tap gets one quick hello, then later taps vary the response', () => {
  const h = harness()
  h.tap()
  assert.deepEqual(h.names(), [], 'wait briefly for a possible second tap')
  h.advance(500)
  assert.deepEqual(h.names(), ['head-hello'])
  h.finish()
  h.advance(2000)
  h.tap()
  h.advance(500)
  assert.deepEqual(h.names(), ['head-hello', 'nose-boop'])
})

test('double and triple taps coalesce into one playful response rather than a reaction per tap', () => {
  for (const count of [2, 3]) {
    const h = harness()
    for (let i = 0; i < count; i++) {
      h.tap()
      h.advance(100)
    }
    h.advance(500)
    assert.deepEqual(h.names(), ['tickled'])
  }
})

test('a stationary hold cuddles once and release does not turn it into a tap', () => {
  const h = harness()
  h.send('press')
  h.advance(700)
  assert.deepEqual(h.names(), [])
  h.advance(500)
  assert.deepEqual(h.names(), ['head-cuddle'])
  h.advance(3000)
  h.send('release')
  h.advance(500)
  assert.deepEqual(h.names(), ['head-cuddle'])
})

test('a swipe cancels a pending hold and responds only if no reciprocal petting follows', () => {
  for (const [gesture, expected] of [
    ['forwardSwipe', 'look-touch-right'],
    ['backwardSwipe', 'look-touch-left'],
  ] as const) {
    const h = harness()
    h.send('press')
    h.advance(150)
    h.send(gesture)
    h.advance(100)
    h.send('release')
    h.advance(1000)
    assert.deepEqual(h.names(), [], 'leave the petting recognition window open')
    h.advance(1000)
    assert.deepEqual(h.names(), [expected])
  }
})

test('reciprocal strokes leave the face and head to the existing petting routine', () => {
  const h = harness()
  h.send('forwardSwipe')
  h.advance(500)
  h.send('backwardSwipe')
  h.advance(2000)
  assert.deepEqual(h.names(), [])
  assert.equal(h.interaction.faceTap(), false, 'do not overwrite the five-second petting expression')
  h.advance(3500)
  assert.equal(h.interaction.faceTap(), true)
})

test('busy contexts drop taps, holds and deferred swipes instead of queueing them', () => {
  for (const mode of ['tap', 'hold', 'swipe']) {
    const h = harness()
    if (mode === 'tap') h.tap()
    else {
      h.send('press')
      if (mode === 'swipe') {
        h.advance(100)
        h.send('forwardSwipe')
      }
    }
    h.busy()
    h.advance(2500)
    h.free()
    h.advance(5000)
    assert.deepEqual(h.names(), [], mode)
  }
})

test('opening another activity cancels only the interaction-owned reaction', () => {
  const h = harness()
  h.interaction.faceTap()
  h.busy()
  h.advance(200)
  assert.equal(h.active(), null)
  assert.equal(h.cancellations(), 1)
  h.free()
  h.advance(3000)
  assert.deepEqual(h.names(), ['head-hello'])
})

test('an external reaction, even the same name, is never cancelled or replaced by a touch or cleanup', () => {
  const h = harness()
  h.interaction.faceTap()
  h.userReaction('head-hello')
  h.advance(1500)
  assert.equal(h.interaction.faceTap(), false)
  assert.equal(h.interaction.reserveLegacy(), false)
  h.interaction.close()
  assert.equal(h.active(), 'head-hello')
  assert.equal(h.cancellations(), 0)
})

test('manual reactions take priority before the first touch as well', () => {
  const h = harness()
  h.userReaction('greeting')
  h.tap()
  h.advance(500)
  assert.deepEqual(h.names(), [])
  assert.equal(h.active(), 'greeting')
})

test('touches during manual playback are dropped even if it ends before release or the tap delay', () => {
  for (const replacedOwn of [false, true]) {
    for (const endBeforeRelease of [false, true]) {
      const h = harness()
      if (replacedOwn) {
        h.interaction.faceTap()
        h.advance(2000)
      }
      h.userReaction('head-hello')
      h.send('press')
      h.advance(100)
      if (endBeforeRelease) h.finish()
      h.send('release', true)
      if (!endBeforeRelease) h.finish()
      h.advance(2000)
      assert.deepEqual(h.names(), replacedOwn ? ['head-hello'] : [])
      assert.equal(h.cancellations(), 0, 'do not cancel the manual owner')
      h.tap()
      h.advance(500)
      assert.equal(h.names().length, replacedOwn ? 2 : 1, 'a fresh gesture still works')
    }
  }
})

test('cooldown bounds rapid face taps and quiet mode passes zero head intensity', () => {
  const h = harness()
  h.quiet()
  assert.equal(h.interaction.faceTap(), true)
  for (let i = 0; i < 20; i++) h.interaction.faceTap()
  assert.equal(h.played.length, 1)
  assert.equal(h.played[0].intensity, 0)
})

test('legacy IMU/petting can take over an owned reaction and reserve the face temporarily', () => {
  const h = harness()
  h.interaction.faceTap()
  assert.equal(h.interaction.reserveLegacy(), true)
  assert.equal(h.active(), null)
  assert.equal(h.interaction.faceTap(), false)
  h.advance(5100)
  assert.equal(h.interaction.faceTap(), true)
})

test('duplicate/stale sensor events cannot farm taps or trigger actions after shutdown', () => {
  const h = harness()
  h.tap()
  h.send('release', true)
  h.interaction.touch({
    gesture: 'release',
    ticks: -1,
    tap: { durationMs: 10, maxMovement: 0, position: 0 },
  })
  h.advance(500)
  assert.deepEqual(h.names(), ['head-hello'])
  h.interaction.close()
  h.advance(5000)
  h.tap()
  h.advance(5000)
  assert.deepEqual(h.names(), ['head-hello'])
  assert.equal(h.timers.size, 0)
})

test('only accepted head gestures teach a favorite and the special response leaves ordinary variants intact', () => {
  const memory = new TouchMemory({ get: () => null, set: () => {} })
  const h = harness(memory)
  for (let i = 0; i < 3; i++) {
    h.interaction.faceTap()
    h.finish()
    h.advance(11000)
    h.userReaction('yes')
    h.tap()
    h.finish()
    h.advance(11000)
  }
  assert.equal(memory.favorite, undefined)
  for (let i = 0; i < 5; i++) {
    h.tap()
    h.advance(500)
    h.finish()
    h.advance(11000)
  }
  assert.equal(memory.favorite, 'tap')
  assert.equal(h.names().at(-2), 'love')
  assert.notEqual(h.names().at(-1), 'love')
})

test('a stroke waits for the hand to leave even after the reciprocal window closes', () => {
  const h = harness()
  h.send('press')
  h.advance(100)
  h.send('forwardSwipe')
  h.advance(2200)
  assert.deepEqual(h.names(), [])
  h.send('release')
  h.advance(100)
  assert.deepEqual(h.names(), ['look-touch-right'])
})

test('a favorite stroke retains its direction and asks for more only on a special response', () => {
  const memory = new TouchMemory({ get: () => null, set: () => {} })
  let requests = 0
  const h = harness(memory, () => requests++)
  for (let i = 0; i < 5; i++) {
    h.send('press')
    h.advance(100)
    h.send('backwardSwipe')
    h.advance(100)
    h.send('release')
    h.advance(2000)
    h.finish()
    h.advance(9000)
  }
  assert.equal(requests, 1)
  assert.deepEqual(h.names(), Array(5).fill('look-touch-left'))
})

test('only an opted-in triple tap replaces the normal tickle, never a hold or a busy interaction', () => {
  let calls = 0
  const enabled = () => {
    calls++
    return true
  }
  const fire = (count: number, action?: () => boolean, busy = false) => {
    const h = harness(undefined, undefined, action)
    for (let i = 0; i < count; i++) h.tap()
    if (busy) h.busy()
    h.advance(400)
    return h.names()
  }
  const disabled = () => false
  assert.deepEqual(fire(3, disabled), ['tickled'])
  assert.deepEqual(fire(3, enabled), [])
  assert.deepEqual(fire(4, enabled), ['tickled'])
  assert.deepEqual(fire(2, enabled), ['tickled'])
  assert.deepEqual(fire(3, enabled, true), [])
  const hold = harness(undefined, undefined, enabled)
  hold.send('press')
  hold.advance(950)
  assert.deepEqual(hold.names(), ['head-cuddle'])
  assert.equal(calls, 1)
})
