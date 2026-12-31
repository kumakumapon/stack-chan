import assert from 'node:assert/strict'
import test from 'node:test'
import { FaceFollow } from './companion-face.js'

function setup() {
  const events: string[] = []
  const moves: number[][] = []
  let hit = 0
  let ready = true
  const controls = {
    camera: {
      start() {
        events.push('start')
      },
      stop() {
        events.push('stop')
      },
      async capture() {
        events.push('capture')
        return {
          width: 160,
          height: 120,
          imageType: 'rgb565le' as const,
          buffer: new ArrayBuffer(0),
          close: () => events.push('close'),
        }
      },
    },
    format: 'rgb565le' as const,
    ready: () => ready,
    detector: { locate: () => hit },
    async read(): Promise<{ y: number; p: number } | undefined> {
      return { y: 0, p: 0 }
    },
    async torque(on: boolean) {
      events.push(on ? 'on' : 'off')
    },
    async move(yaw: number, pitch: number) {
      moves.push([yaw, pitch])
    },
    greet() {
      events.push('hello')
      return { cancel: () => true }
    },
    finish(failed: boolean) {
      events.push(failed ? 'failed' : 'done')
    },
  }
  const session = new FaceFollow(controls)
  return {
    session,
    controls,
    events,
    moves,
    face(x: number, y: number) {
      hit = x + y * 160 + 1
    },
    miss() {
      hit = 0
    },
    block() {
      ready = false
    },
  }
}

test('require stable hits, suppress jitter, cap travel and release resources on preemption', async () => {
  const h = setup()
  await h.session.start()
  for (let i = 0; i < 10; i++) {
    h.face(i % 2 ? 72 : 88, 62)
    await h.session.tick(i * 400)
  }
  assert.equal(h.moves.length, 0)
  h.face(12, 14)
  await h.session.tick(4000)
  await h.session.tick(4400)
  assert.equal(h.moves.length, 0)
  for (let i = 0; i < 40; i++) await h.session.tick(4800 + i * 100)
  assert(h.moves.length > 5)
  let previous = [0, 0]
  for (const move of h.moves) {
    assert(move[0] > 0 && move[0] <= 0.44)
    assert(move[1] < 0 && move[1] >= -0.21)
    assert(move.every((angle, axis) => Math.abs(angle - previous[axis]) < 0.03001))
    previous = move
  }
  const count = h.moves.length
  h.block()
  await h.session.tick(9100)
  await h.session.tick(9200)
  assert.equal(h.moves.length, count)
  assert.deepEqual(h.events.slice(-3), ['off', 'stop', 'done'])
  assert.equal(h.events.filter((e) => e === 'capture').length, h.events.filter((e) => e === 'close').length)
})

test('restart from measured head angles and refuse invalid or preempted readings', async () => {
  for (const mode of ['resume', 'invalid', 'far', 'cancel']) {
    const h = setup()
    h.controls.read = async () => {
      if (mode === 'cancel') h.block()
      if (mode === 'invalid') return undefined
      return { y: mode === 'far' ? 0.7 : 0.4, p: 0.2 }
    }
    await h.session.start()
    h.face(120, 60)
    for (const time of [0, 400, 800]) await h.session.tick(time)
    if (mode === 'resume') {
      assert(Math.abs(h.moves[0][0] - 0.37) < 0.001)
      assert.equal(h.moves[0][1], 0.2)
      h.session.stop()
    } else {
      assert(!h.events.includes('on'))
      assert(h.events.includes('stop'))
    }
  }
})

test('greet only after confirmed presence, ten seconds away and a stable return', async () => {
  const h = setup()
  await h.session.start()
  let now = 0
  const frames = async (count: number) => {
    for (let i = 0; i < count; i++) {
      await h.session.tick(now)
      now += 400
    }
  }
  await frames(30)
  h.face(80, 60)
  await frames(4)
  h.miss()
  await frames(10)
  h.face(80, 60)
  await frames(3)
  h.miss()
  await frames(28)
  h.face(80, 60)
  await frames(2)
  assert(!h.events.includes('hello'))
  await frames(20)
  assert.equal(h.events.filter((e) => e === 'hello').length, 1)
  h.session.stop()
})

test('stop invalidates a pending capture, closes its frame and prevents overlapping reads', async () => {
  const h = setup()
  await h.session.start()
  h.face(130, 70)
  await h.session.tick(0)
  await h.session.tick(400)
  const pending = h.session.tick(800)
  const second = h.session.tick(1200)
  h.session.stop()
  await second
  await pending
  assert.equal(h.events.filter((e) => e === 'close').length, 3)
  assert.equal(h.moves.length, 0)
})

test('detector failure closes the disposable frame and stops the camera', async () => {
  const h = setup()
  h.controls.detector.locate = () => {
    throw Error('bad frame')
  }
  await h.session.start()
  await h.session.tick(0)
  assert.deepEqual(h.events, ['start', 'capture', 'close', 'stop', 'failed'])
})
