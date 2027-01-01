import assert from 'node:assert/strict'
import { dirname, resolve } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { writeAliasPackage, writeAliasPackageSubpath } from '../modules/testing/node-alias-package.js'
import { carryState } from './companion-carry.js'
import { isCompanionIdleSuppressed, suppressCompanionIdle } from './companion-idle.js'

const appRoot = dirname(fileURLToPath(import.meta.url))
const hostRoot = resolve(process.cwd(), 'host')
const compiledHost = resolve(appRoot, '..')
writeAliasPackage(hostRoot, 'reaction-types', resolve(compiledHost, 'modules/reaction/reaction-types.js'))
writeAliasPackage(hostRoot, 'companion-carry', resolve(appRoot, 'companion-carry.js'))
writeAliasPackage(hostRoot, 'companion-idle', resolve(appRoot, 'companion-idle.js'))
writeAliasPackage(hostRoot, 'companion-interaction', resolve(appRoot, 'companion-interaction.js'))
writeAliasPackage(hostRoot, 'companion-memory', resolve(appRoot, 'companion-memory.js'))
writeAliasPackage(hostRoot, 'companion-signal', resolve(hostRoot, 'app/companion-signal.ts'))
writeAliasPackage(hostRoot, 'companion-sound', resolve(hostRoot, 'app/companion-sound.ts'))
writeAliasPackage(hostRoot, 'companion-weather', resolve(hostRoot, 'app/companion-weather.ts'))
writeAliasPackage(hostRoot, 'weather-model', resolve(appRoot, 'weather-model.js'))
const workshopStub = resolve(hostRoot, 'app/default-behavior/__tests__/face-init/workshop-stub.ts')
writeAliasPackage(hostRoot, 'workshop-service', workshopStub)
writeAliasPackage(hostRoot, 'memory-game', resolve(appRoot, 'memory-game.js'))
writeAliasPackage(hostRoot, 'rhythm-game', resolve(appRoot, 'rhythm-game.js'))
writeAliasPackage(hostRoot, 'monotonic-clock', resolve(hostRoot, 'app/monotonic-clock.ts'))
writeAliasPackage(hostRoot, 'preference', resolve(compiledHost, 'modules/testing/fakes/preference.js'), {
  hasDefaultExport: true,
})
writeAliasPackageSubpath(hostRoot, 'effects', 'speech-balloon', resolve(hostRoot, 'modules/testing/fakes/balloon.ts'))
writeAliasPackage(hostRoot, 'time', resolve(compiledHost, 'modules/testing/fakes/time.js'), { hasDefaultExport: true })
writeAliasPackage(hostRoot, 'companion-battery', resolve(appRoot, 'companion-battery.js'))
writeAliasPackage(hostRoot, 'localization', resolve(compiledHost, 'modules/testing/fakes/localization.js'))
writeAliasPackage(hostRoot, 'companion-time', resolve(appRoot, 'companion-time.js'))
writeAliasPackage(hostRoot, 'timezone-model', resolve(compiledHost, 'modules/preferences/timezone-model.js'))
writeAliasPackage(hostRoot, 'modules', resolve(compiledHost, 'modules/testing/fakes/modules.js'), {
  hasDefaultExport: true,
})
writeAliasPackage(hostRoot, 'timer', resolve(compiledHost, 'modules/testing/fakes/timer.js'), {
  hasDefaultExport: true,
})
const { default: Timer } = await import('../modules/testing/fakes/timer.js')
const { resetModules } = await import('../modules/testing/fakes/modules.js')
// Load this platform boundary through Node's TS stripping. The unit build's
// deliberately opaque StackchanContext fake cannot typecheck the full MOD API.
const { installCompanion } = (await import(
  pathToFileURL(resolve(hostRoot, 'app/default-behavior/companion.ts')).href
)) as { installCompanion(robot: unknown, options: unknown): void }

test('real Companion idle checks respect temporary suppression and user settings, while explicit play works', () => {
  Timer.reset()
  const originalNow = Date.now
  const originalRandom = Math.random
  const originalTrace = globalThis.trace
  let now = 0
  const reactions: string[] = []
  const performances: string[] = []
  const buttons: { key: string; callback: () => void }[] = []
  let close: (() => void) | undefined
  const controller: { companionIdle: boolean; onCompanionTap?: () => void } = { companionIdle: true }
  const settings = { greetingOnBoot: false, idleReactions: true }
  const robot = {
    ui: { application: { behavior: controller }, closeDrawer: () => undefined, showFace: () => undefined },
    conversation: {},
    audio: { isActive: false },
    reaction: { status: () => ({}), play: (name: string) => reactions.push(name) },
    performance: {
      status: () => ({}),
      play: (name: string) => {
        performances.push(name)
        return { ok: true }
      },
    },
    drawer: { addDrawerButton: (button: (typeof buttons)[number]) => buttons.push(button) },
    lifecycle: {
      onClose: (handler: () => void) => {
        close = handler
      },
    },
  }
  try {
    Date.now = () => now
    Math.random = () => 0
    globalThis.trace = () => undefined
    installCompanion(
      robot as unknown as Parameters<typeof installCompanion>[0],
      { config: { companion: settings } } as never,
    )
    const release = suppressCompanionIdle(robot)
    now += 60000
    Timer.advance(60000)
    assert.equal(reactions.length, 0, 'waiting reactions are blocked')
    buttons.find((button) => button.key === 'companion-cheer')?.callback()
    assert.deepEqual(performances, ['cheer'], 'user-started performance is still available')
    release()
    now += 60000
    Timer.advance(60000)
    assert.equal(reactions.length, 1)
    const releaseAgain = suppressCompanionIdle(robot)
    settings.idleReactions = false
    releaseAgain()
    now += 60000
    Timer.advance(60000)
    assert.equal(reactions.length, 1, 'releasing suppression must preserve the changed preference')
    assert.equal(settings.idleReactions, false)
    assert.equal(isCompanionIdleSuppressed(robot), false)
    close?.()
    now += 60000
    Timer.advance(60000)
    assert.equal(reactions.length, 1, 'host close must clear waiting callbacks')
    assert.equal(controller.onCompanionTap, undefined)
  } finally {
    Date.now = originalNow
    Math.random = originalRandom
    globalThis.trace = originalTrace
  }
})

type LowBatteryOptions = {
  level?: () => number | undefined
  setting?: number | boolean
  remoteState?: string
  busy?: () => boolean
  startEpoch?: number
  extraSettings?: Record<string, unknown>
  timezone?: string
}

function lowBatteryHarness(options: LowBatteryOptions = {}) {
  Timer.reset()
  const original = { now: Date.now, random: Math.random, trace: globalThis.trace }
  let now = options.startEpoch ?? 0
  Date.now = () => now
  Math.random = () => 0
  globalThis.trace = () => undefined
  resetModules(options.level ? { 'battery-status': options.level } : {})
  const reactions: string[] = []
  const intensities: (number | undefined)[] = []
  const balloons: string[] = []
  let hides = 0
  let close: (() => void) | undefined
  const remote =
    options.remoteState === undefined
      ? undefined
      : { state: options.remoteState, activationState: 'inactive', subscribe: () => () => undefined }
  const robot = {
    ui: { application: { behavior: { companionIdle: true } }, closeDrawer: () => undefined, showFace: () => undefined },
    conversation: { remoteSession: remote },
    audio: {
      get isActive() {
        return options.busy?.() ?? false
      },
    },
    reaction: {
      status: () => ({}),
      play: (name: string, playOptions?: { intensity?: number }) => {
        reactions.push(name)
        intensities.push(playOptions?.intensity)
      },
    },
    performance: { status: () => ({}), play: () => ({ ok: true }) },
    drawer: { addDrawerButton: () => undefined },
    showBalloon: (text: string) => balloons.push(text),
    hideBalloon: () => {
      hides += 1
    },
    lifecycle: { onClose: (handler: () => void) => (close = handler) },
  }
  const settings: Record<string, unknown> = { greetingOnBoot: false, idleReactions: true, ...options.extraSettings }
  if (options.setting !== undefined) settings.lowBatteryNotice = options.setting
  installCompanion(
    robot as never,
    { config: { companion: settings, time: options.timezone ? { timezone: options.timezone } : undefined } } as never,
  )
  return {
    reactions,
    intensities,
    balloons,
    hides: () => hides,
    // The fake Timer fires each rescheduled callback once per call, so step in small increments.
    advance(ms: number) {
      for (let elapsed = 0; elapsed < ms; elapsed += 1000) {
        now += 1000
        Timer.advance(1000)
      }
    },
    close: () => close?.(),
    restore() {
      Date.now = original.now
      Math.random = original.random
      globalThis.trace = original.trace
      resetModules()
    },
  }
}

test('low battery shows one notice, then hides only its own balloon', () => {
  const h = lowBatteryHarness({ level: () => 5 })
  try {
    h.advance(6000)
    assert.equal(h.balloons.length, 1)
    assert.equal(h.hides(), 0, 'balloon is visible right after the notice')
    h.advance(10000)
    assert.equal(h.hides(), 1, 'the notice balloon disappears on its own')
    h.advance(10 * 60000)
    assert.equal(h.balloons.length, 1, 'the notice is not repeated while the battery stays low')
  } finally {
    h.restore()
  }
})

test('the notice timer does not hide a balloon it did not show, and close cancels it', () => {
  let level = 90
  const h = lowBatteryHarness({ level: () => level })
  try {
    h.advance(6000)
    h.advance(120000)
    assert.equal(h.balloons.length, 0)
    assert.equal(h.hides(), 0, 'nothing of ours to hide')
    level = 5
    h.advance(120000)
    assert.equal(h.balloons.length, 1)
    h.close()
    h.advance(60000)
    assert.equal(h.hides(), 0, 'closing cancels the pending hide')
  } finally {
    h.restore()
  }
})

test('while busy the notice is deferred without being consumed, then shown once free', () => {
  let busy = true
  const h = lowBatteryHarness({ level: () => 5, busy: () => busy })
  try {
    h.advance(3 * 60000)
    assert.equal(h.balloons.length, 0)
    busy = false
    h.advance(2 * 60000)
    assert.equal(h.balloons.length, 1)
  } finally {
    h.restore()
  }
})

test('an active conversation defers the notice', () => {
  const h = lowBatteryHarness({ level: () => 5, remoteState: 'listening' })
  try {
    h.advance(3 * 60000)
    assert.equal(h.balloons.length, 0)
  } finally {
    h.restore()
  }
})

test('setting lowBatteryNotice to 0 disables both notice and idle reduction', () => {
  for (const setting of [0, false]) {
    const h = lowBatteryHarness({ level: () => 5, setting })
    try {
      h.advance(10 * 60000)
      assert.equal(h.balloons.length, 0)
      assert.ok(new Set(h.reactions).size > 1, 'ordinary idle variety is kept')
    } finally {
      h.restore()
    }
  }
})

test('low battery stretches idle gaps and narrows the candidates', () => {
  const normal = lowBatteryHarness({ level: () => 90 })
  let normalReactions: string[]
  try {
    normal.advance(20 * 60000)
    normalReactions = [...normal.reactions]
  } finally {
    normal.restore()
  }
  const low = lowBatteryHarness({ level: () => 5 })
  try {
    low.advance(20 * 60000)
    assert.ok(low.reactions.length > 0)
    assert.ok(low.reactions.length < normalReactions.length, 'fewer idle reactions while low')
    assert.deepEqual(new Set(low.reactions), new Set(['sleepy-yawn']), 'only the calm reaction is used')
    assert.ok(new Set(normalReactions).size > 1, 'normal mode keeps its variety')
  } finally {
    low.restore()
  }
})

test('without a battery reader nothing changes and nothing is shown', () => {
  const h = lowBatteryHarness()
  try {
    h.advance(20 * 60000)
    assert.equal(h.balloons.length, 0)
    assert.ok(h.reactions.length > 0, 'ordinary idle reactions continue')
  } finally {
    h.restore()
  }
})

const SYNCED_MIDNIGHT_UTC = Date.UTC(2026, 9, 11, 0, 0, 0)
// 14:00 UTC is 23:00 in Tokyo (inside the default quiet window) and 14:00 in London (outside).
const NIGHT_JST = SYNCED_MIDNIGHT_UTC + 14 * 3600000

type Harness = {
  reactions: { name: string; intensity?: number }[]
  performances: string[]
  advance(ms: number): void
  close(): void
}

/** Boots Companion with a stubbed clock; `epoch` is the Date.now() value at install. */
function boot(epoch: number, settings: Record<string, unknown>, timezone: string | undefined, tts = 'local'): Harness {
  Timer.reset()
  let now = epoch
  const reactions: Harness['reactions'] = []
  const performances: string[] = []
  let close: (() => void) | undefined
  const robot = {
    ui: { application: { behavior: { companionIdle: true } }, closeDrawer: () => undefined, showFace: () => undefined },
    conversation: {},
    audio: { isActive: false },
    reaction: {
      status: () => ({}),
      play: (name: string, options?: { intensity?: number }) => reactions.push({ name, intensity: options?.intensity }),
    },
    performance: {
      status: () => ({}),
      play: (name: string) => {
        performances.push(name)
        return { ok: true }
      },
    },
    drawer: { addDrawerButton: () => undefined },
    lifecycle: {
      onClose: (handler: () => void) => {
        close = handler
      },
    },
  }
  Date.now = () => now
  Math.random = () => 0
  globalThis.trace = () => undefined
  installCompanion(robot, {
    config: { companion: settings, time: timezone ? { timezone } : undefined, tts: { type: tts } },
  })
  return {
    reactions,
    performances,
    advance(ms) {
      now += ms
      Timer.advance(ms)
    },
    close: () => close?.(),
  }
}

function withClock(run: () => void) {
  const originalNow = Date.now
  const originalRandom = Math.random
  const originalTrace = globalThis.trace
  try {
    run()
  } finally {
    Date.now = originalNow
    Math.random = originalRandom
    globalThis.trace = originalTrace
  }
}

test('idle reactions: unsynced clock keeps the legacy candidates and intensity even when quiet hours are on', () => {
  withClock(() => {
    const h = boot(0, { greetingOnBoot: false, idleReactions: true, quietHours: 1 }, 'tokyo')
    h.advance(60000)
    assert.deepEqual(h.reactions, [{ name: 'yes', intensity: 0.2 }])
    h.close()
  })
})

test('idle reactions: synced quiet hours use only sleepy-yawn at low intensity', () => {
  withClock(() => {
    const h = boot(NIGHT_JST, { greetingOnBoot: false, idleReactions: true, quietHours: 1 }, 'tokyo')
    h.advance(60000)
    assert.ok(h.reactions.length >= 1)
    assert.deepEqual(new Set(h.reactions.map((r) => r.name)), new Set(['sleepy-yawn']))
    assert.ok(h.reactions.every((r) => r.intensity === 0.1))
    h.close()
  })
})

test('idle reactions: outside the window, or with quiet hours unset, behave as before', () => {
  withClock(() => {
    const outside = boot(NIGHT_JST, { greetingOnBoot: false, idleReactions: true, quietHours: 1 }, 'london')
    outside.advance(60000)
    assert.deepEqual(outside.reactions, [{ name: 'yes', intensity: 0.2 }])
    outside.close()
    const off = boot(NIGHT_JST, { greetingOnBoot: false, idleReactions: true }, 'tokyo')
    off.advance(60000)
    assert.deepEqual(off.reactions, [{ name: 'yes', intensity: 0.2 }])
    off.close()
  })
})

test('idle reactions: missing timezone falls back to the default zone and a custom window is honored', () => {
  withClock(() => {
    const custom = boot(
      NIGHT_JST,
      { greetingOnBoot: false, idleReactions: true, quietHours: 1, quietStart: 0, quietEnd: 1410 },
      undefined,
    )
    custom.advance(60000)
    assert.equal(custom.reactions[0]?.name, 'sleepy-yawn')
    custom.close()
  })
})

test('boot greeting: unsynced clock keeps the legacy path', () => {
  withClock(() => {
    const local = boot(0, { idleReactions: false, quietHours: 1 }, 'tokyo')
    local.advance(800)
    assert.deepEqual(local.reactions, [{ name: 'greeting', intensity: 0.3 }])
    local.close()
    const remote = boot(0, { idleReactions: false, quietHours: 1 }, 'tokyo', 'voicevox')
    remote.advance(800)
    assert.deepEqual(remote.performances, ['greeting'])
    remote.close()
  })
})

test('boot greeting: synced quiet hours play only a faint reaction, never a performance', () => {
  withClock(() => {
    const h = boot(NIGHT_JST, { idleReactions: false, quietHours: 1 }, 'tokyo', 'voicevox')
    h.advance(800)
    assert.deepEqual(h.performances, [])
    assert.deepEqual(h.reactions, [{ name: 'greeting', intensity: 0.1 }])
    h.close()
  })
})

test('boot greeting: a synced morning greets more strongly than a synced day', () => {
  withClock(() => {
    const morning = boot(SYNCED_MIDNIGHT_UTC, { idleReactions: false }, 'tokyo') // 09:00 JST
    morning.advance(800)
    const day = boot(SYNCED_MIDNIGHT_UTC + 3 * 3600000, { idleReactions: false }, 'tokyo') // 12:00 JST
    day.advance(800)
    assert.equal(morning.reactions[0]?.name, 'greeting')
    assert.ok((morning.reactions[0]?.intensity ?? 0) > (day.reactions[0]?.intensity ?? 1))
    morning.close()
    day.close()
  })
})

test('low battery during quiet hours: the quieter setting wins and the notice still appears once', () => {
  // 14:00 UTC is 23:00 in Tokyo, inside the default quiet window.
  const night = Date.UTC(2026, 9, 11, 14, 0, 0)
  const both = lowBatteryHarness({
    level: () => 5,
    startEpoch: night,
    timezone: 'tokyo',
    extraSettings: { quietHours: 1 },
  })
  try {
    both.advance(20 * 60000)
    assert.equal(both.balloons.length, 1, 'the one-time notice is still shown')
    // Reaction 0 is the notice yawn; the rest are idle reactions.
    const idleNames = both.reactions.slice(1)
    const idleIntensities = both.intensities.slice(1)
    assert.ok(idleNames.length > 0)
    assert.ok(idleNames.every((name) => name === 'sleepy-yawn'))
    assert.ok(idleIntensities.every((intensity) => intensity === 0.1))
    const quietOnly = lowBatteryHarness({
      level: () => 90,
      startEpoch: night,
      timezone: 'tokyo',
      extraSettings: { quietHours: 1 },
    })
    try {
      quietOnly.advance(20 * 60000)
      assert.ok(idleNames.length < quietOnly.reactions.length, 'low battery still stretches the idle gap')
    } finally {
      quietOnly.restore()
    }
  } finally {
    both.restore()
  }
})

test('normal idle varies its expanded gestures without repeating the previous reaction', () => {
  const h = lowBatteryHarness()
  try {
    // Alternate deterministic samples to explore beyond the original three gestures.
    let sample = 0
    Math.random = () => ((sample++ * 7) % 17) / 17
    h.advance(30 * 60000)
    assert.ok(new Set(h.reactions).size > 3, 'normal idle should explore more gestures')
    for (let index = 1; index < h.reactions.length; index++) {
      assert.notEqual(h.reactions[index], h.reactions[index - 1], 'adjacent idle gestures should differ')
    }
    h.close()
    const count = h.reactions.length
    h.advance(120000)
    assert.equal(h.reactions.length, count, 'close stops idle playback')
  } finally {
    h.restore()
  }
})

test('touch wiring yields to conversation, apps, audio, MODs and idle suppression, and cleans up on close', async () => {
  Timer.reset()
  const { default: Time } = await import('../modules/testing/fakes/time.js')
  Time.reset()
  const originalTrace = globalThis.trace
  globalThis.trace = () => undefined
  const controller = { companionIdle: true } as {
    companionIdle: boolean
    onCompanionTap?: () => void
    onCompanionPetting?: () => boolean
    onCompanionMotion?: () => boolean
    onCompanionSignal?: () => boolean
  }
  const played: string[] = []
  let active: string | null = null
  let close: (() => void) | undefined
  let touch: ((event: { gesture: string; tap?: object; ticks: number }) => void) | undefined
  let removed = false
  const remote = { state: 'standby', activationState: 'inactive', subscribe: () => () => undefined }
  const effects = new Set<unknown>()
  let select: ((target: unknown, value: string) => void) | undefined
  let clap: typeof select
  let personality: typeof select
  const robot = {
    ui: {
      application: { behavior: controller },
      closeDrawer: () => undefined,
      addEffect: (effect: unknown) => effects.add(effect),
      removeEffect: (effect: unknown) => effects.delete(effect),
    },
    conversation: { remoteSession: remote },
    audio: { isActive: false },
    performance: { status: () => ({ active: null }) },
    reaction: {
      status: () => ({ active }),
      play: () => undefined,
      playOwned: (name: string) => {
        played.push(name)
        active = name
        return {
          ok: true,
          cancel: () => {
            active = null
            return true
          },
        }
      },
    },
    touchPanel: {
      subscribe: (callback: typeof touch) => {
        touch = callback
        return () => {
          removed = true
        }
      },
    },
    drawer: {
      addDrawerButton(button: { key: string; callback: typeof select }) {
        if (button.key === 'companion-signal') select = button.callback
        if (button.key === 'companion-clap') clap = button.callback
        if (button.key === 'companion-personality') personality = button.callback
      },
    },
    lifecycle: {
      onClose: (handler: () => void) => {
        close = handler
      },
    },
  }
  let now = 0
  const advance = (ms: number) => {
    now += ms
    Time.setTicks(now)
    Timer.advance(ms)
  }
  const tap = () => {
    touch?.({ gesture: 'press', ticks: ++now })
    advance(100)
    touch?.({ gesture: 'release', tap: { durationMs: 100, maxMovement: 0 }, ticks: ++now })
    advance(400)
  }
  try {
    resetModules()
    installCompanion(robot, {
      config: { companion: { greetingOnBoot: false, idleReactions: false, lowBatteryNotice: false } },
    })
    tap()
    assert.deepEqual(played, ['head-hello'])
    remote.activationState = 'active'
    advance(100)
    assert.equal(active, null, 'arming conversation cancels our reaction')
    tap()
    remote.activationState = 'inactive'
    remote.state = 'listening'
    tap()
    remote.state = 'standby'
    controller.companionIdle = false
    tap()
    controller.companionIdle = true
    robot.audio.isActive = true
    tap()
    robot.audio.isActive = false
    const release = suppressCompanionIdle(robot)
    tap()
    release()
    resetModules({ mod: {} })
    tap()
    resetModules()
    assert.deepEqual(played, ['head-hello'], 'busy inputs are dropped')
    tap()
    assert.deepEqual(played, ['head-hello', 'nose-boop'])
    select?.(robot, '3')
    assert.equal(controller.onCompanionSignal?.(), true)
    assert.equal(controller.onCompanionMotion?.(), false)
    assert.equal(controller.onCompanionPetting?.(), false)
    assert.equal(effects.size, 1)
    tap()
    assert.deepEqual(played, ['head-hello', 'nose-boop'], 'teaching must not queue an ordinary tap')
    remote.activationState = 'active'
    advance(100)
    assert.equal(controller.onCompanionSignal?.(), false)
    assert.equal(effects.size, 0)
    remote.activationState = 'inactive'
    controller.companionIdle = false
    select?.(robot, '3')
    assert.equal(effects.size, 0, 'a signal must not take over a Mini App')
    controller.companionIdle = true
    select?.(robot, '3')
    tap()
    tap()
    tap()
    // Finish the demonstration, including the gap before the reply window.
    advance(200)
    advance(502)
    advance(502)
    advance(800)
    tap()
    tap()
    tap()
    assert.equal(active, 'yes')
    remote.activationState = 'active'
    advance(100)
    assert.equal(active, null, 'conversation interrupts the nod')
    assert.equal(effects.size, 0)
    remote.activationState = 'inactive'
    personality?.(robot, 'calm')
    personality?.(robot, 'status')
    assert.equal((Array.from(effects)[0] as { text: string }).text, 'personality.calm / mood.active')
    personality?.(robot, 'forget')
    assert.equal((Array.from(effects)[0] as { text: string }).text, 'personality.balanced / mood.balanced')
    advance(2600)
    assert.equal(effects.size, 0)
    let push: (bytes: Uint8Array) => void = () => assert.fail('input not started')
    const events: string[] = []
    resetModules({
      'stackchan-gateway-microphone': (_send: unknown, _fail: unknown, local: typeof push) => ({
        start() {
          push = local
          events.push('start')
        },
        stop() {
          events.push('stop')
        },
      }),
    })
    Object.assign(robot.audio, {
      toneOwned(hz: number) {
        events.push(String(hz))
      },
    })
    remote.activationState = 'active'
    clap?.(robot, 'normal')
    assert.equal(events.length, 0)
    remote.activationState = 'inactive'
    clap?.(robot, 'normal')
    assert.equal(effects.size, 1)
    const samples = new Int16Array(16000 * 2)
    samples.fill(2200, 4800, 5120)
    samples.fill(-6000, 11200, 11520)
    push(new Uint8Array(samples.buffer))
    advance(20)
    assert.deepEqual(events, ['start', 'stop', '660'])
    advance(400)
    assert.equal(events.at(-1), '990')
    assert.equal(active, 'wink')
    advance(1300)
    assert.equal(effects.size, 0)
    clap?.(robot, 'low')
    remote.activationState = 'active'
    advance(40)
    assert.deepEqual(events.slice(-2), ['start', 'stop'])
    remote.activationState = 'inactive'
    clap?.(robot, 'high')
    touch?.({ gesture: 'press', ticks: now })
    assert.equal(effects.size, 0)
    assert.deepEqual(events.slice(-2), ['start', 'stop'])
    clap?.(robot, 'normal')
    advance(20020)
    assert.equal(events.at(-1), 'stop')
    select?.(robot, '4')
    assert.equal(effects.size, 1)
    clap?.(robot, 'normal')
    assert.equal(events.at(-1), 'start')
    close?.()
    assert.deepEqual(events.slice(-2), ['start', 'stop'])
    assert.equal(effects.size, 0)
    assert.equal(controller.onCompanionSignal, undefined)
    assert.equal(active, null)
    assert.equal(removed, true)
    assert.equal(controller.onCompanionTap, undefined)
    assert.equal(controller.onCompanionPetting, undefined)
    assert.equal(controller.onCompanionMotion, undefined)
  } finally {
    globalThis.trace = originalTrace
    resetModules()
    Time.reset()
  }
})

test('the janken and fortune drawer entries open the play pack games, or keep the hand signs without them', async () => {
  const { JANKEN_APP_ID } = await import('./janken-game.js')
  const { FORTUNE_APP_ID } = await import('./fortune.js')
  const originalTrace = globalThis.trace
  globalThis.trace = () => undefined
  try {
    for (const installed of [true, false]) {
      Timer.reset()
      const launched: string[] = []
      const hands: string[] = []
      const buttons: { key: string; callback: () => void }[] = []
      let close: (() => void) | undefined
      const controller = {
        companionIdle: true,
        launchMiniApp: (id: string) => {
          launched.push(id)
          return true
        },
      }
      const robot = {
        ui: {
          application: { behavior: controller },
          closeDrawer: () => undefined,
          showFace: () => undefined,
          setHandAnimation: (name: string) => hands.push(name),
        },
        conversation: {},
        audio: { isActive: false },
        reaction: { status: () => ({}), play: () => undefined },
        performance: { status: () => ({}), play: () => ({ ok: true }) },
        drawer: { addDrawerButton: (button: (typeof buttons)[number]) => buttons.push(button) },
        lifecycle: { onClose: (handler: () => void) => (close = handler) },
      }
      // Targets without the games leave their UI modules out of the build.
      resetModules(installed ? { 'janken-mini-app': {}, 'fortune-mini-app': {} } : {})
      installCompanion(robot, { config: { companion: { greetingOnBoot: false, idleReactions: false } } } as never)
      buttons.find((button) => button.key === 'companion-janken')?.callback()
      const fortune = buttons.find((button) => button.key === 'companion-fortune')
      fortune?.callback()
      if (installed) {
        assert.deepEqual(launched, [JANKEN_APP_ID, FORTUNE_APP_ID], 'drawer ids match the registered games')
        assert.deepEqual(hands, [], 'the game replaces the endless hand-sign loop')
      } else {
        assert.deepEqual(launched, [], 'nothing launches without the games')
        assert.deepEqual(hands, ['rock-paper-scissors'], 'targets without the games keep the hand signs')
        assert.equal(fortune, undefined, 'no dead fortune entry')
      }
      close?.()
    }
  } finally {
    globalThis.trace = originalTrace
    resetModules()
  }
})

test('carry mode is optional, yields to conversation and releases the sensor hook on close', async () => {
  const { default: Time } = await import('../modules/testing/fakes/time.js')
  const { default: Preference, resetPreference } = await import('../modules/testing/fakes/preference.js')
  const originalTrace = globalThis.trace
  const played: string[] = []
  let toggle: (() => void) | undefined
  let close: (() => void) | undefined
  let current: string | null = null
  const imu: { onSample?(sample: { accelerometer: { x: number; y: number; z: number } }): void } = {}
  const remote = { state: 'standby', activationState: 'inactive', subscribe: () => () => undefined }
  const robot = {
    imu,
    ui: { application: { behavior: { companionIdle: true } } },
    audio: { isActive: false },
    conversation: { remoteSession: remote },
    performance: { status: () => ({ active: null }) },
    reaction: {
      status: () => ({ active: current }),
      playOwned: (name: string) => {
        played.push(name)
        current = name
        return {
          ok: true,
          cancel() {
            if (current !== name) return false
            current = null
            return true
          },
        }
      },
    },
    drawer: {
      addDrawerButton(button: { key: string; callback: () => void }) {
        if (button.key === 'companion-carry') toggle = button.callback
      },
      setDrawerButtonState() {},
    },
    lifecycle: {
      onClose(handler: () => void) {
        close = handler
      },
    },
  }
  let now = 0
  const hold = (x: number, samples: number) => {
    for (let i = 0; i < samples; i++) {
      now += 100
      Time.setTicks(now)
      imu.onSample?.({ accelerometer: { x, y: Math.sqrt(1 - x * x), z: 0 } })
    }
  }
  try {
    Timer.reset()
    resetPreference()
    resetModules()
    globalThis.trace = () => undefined
    installCompanion(robot, { config: { companion: { greetingOnBoot: false, idleReactions: false } } })
    assert(toggle)
    toggle()
    hold(0, 10)
    hold(0.4, 12)
    assert(!carryState(robot).held)
    toggle()
    hold(0, 10)
    hold(0.4, 12)
    assert.deepEqual(played, ['head-cuddle'])
    assert(carryState(robot).held)
    for (const x of [-0.4, 0.4, -0.4, 0.4]) hold(x, 4)
    assert(carryState(robot).sleeping)
    assert.equal(current, null, 'only the pickup response yields to sleep')
    remote.activationState = 'active'
    hold(0.4, 2)
    assert(!carryState(robot).sleeping && carryState(robot).held)
    hold(0, 25)
    assert.deepEqual(played, ['head-cuddle'])
    assert(!carryState(robot).held)
    close?.()
    assert.equal(imu.onSample, undefined)
    const saved = JSON.parse(String(Preference.get('sc_touch', 'state')))
    assert.deepEqual(saved.samples, ['calm'])
  } finally {
    globalThis.trace = originalTrace
    resetPreference()
    Time.reset()
    Timer.reset()
  }
})

test('a favorite rub invites another touch briefly, without nudging the user during other activities', async () => {
  const { default: Time } = await import('../modules/testing/fakes/time.js')
  const { resetPreference } = await import('../modules/testing/fakes/preference.js')
  const originalTrace = globalThis.trace
  const effects = new Set<unknown>()
  const controller: { companionIdle: boolean; onCompanionPetting?: () => unknown } = { companionIdle: true }
  let close: (() => void) | undefined
  const robot = {
    ui: {
      application: { behavior: controller },
      addEffect: (effect: unknown) => effects.add(effect),
      removeEffect: (effect: unknown) => effects.delete(effect),
    },
    conversation: {},
    audio: { isActive: false },
    reaction: { status: () => ({ active: null }) },
    performance: { status: () => ({ active: null }) },
    drawer: { addDrawerButton: () => undefined },
    lifecycle: {
      onClose(handler: () => void) {
        close = handler
      },
    },
  }
  try {
    Timer.reset()
    Time.reset()
    resetModules()
    resetPreference({ 'sc_touch.state': JSON.stringify({ history: ['pet', 'pet', 'pet'], pattern: [] }) })
    globalThis.trace = () => undefined
    installCompanion(robot, { config: { companion: { greetingOnBoot: false, idleReactions: false } } })
    assert.equal(controller.onCompanionPetting?.(), 'favorite')
    assert.equal(effects.size, 1)
    Time.setTicks(3000)
    Timer.advance(3000)
    assert.equal(effects.size, 0)
    assert.equal(controller.onCompanionPetting?.(), true)
    assert.equal(effects.size, 0, 'a quick repeat should not request another rub')
    controller.companionIdle = false
    Time.setTicks(35000)
    assert.equal(controller.onCompanionPetting?.(), false)
    assert.equal(effects.size, 0)
  } finally {
    close?.()
    globalThis.trace = originalTrace
    resetPreference()
    Timer.reset()
    Time.reset()
  }
})

test('weather settings gate requests, supersede old regions and drop results after leaving the face', async () => {
  const { resetPreference } = await import('../modules/testing/fakes/preference.js')
  const { service } = (await import(pathToFileURL(workshopStub).href)) as {
    service: { request(action: string, body: { region: string }): Promise<unknown> }
  }
  const realNow = Date.now
  const previous = service.request
  const originalTrace = globalThis.trace
  const requests: { region: string; reply(value: unknown): void }[] = []
  const speech: string[] = []
  const effects = new Set<{ text: string }>()
  const controller = { companionIdle: true }
  type Button = { key: string; callback(robot: unknown, value?: string): void }
  const buttons = new Map<string, Button>()
  let close: (() => void) | undefined
  const robot = {
    ui: {
      application: { behavior: controller },
      addEffect: (effect: { text: string }) => effects.add(effect),
      removeEffect: (effect: { text: string }) => effects.delete(effect),
      closeDrawer() {},
    },
    conversation: {},
    audio: {
      isActive: false,
      async say(text: string) {
        speech.push(text)
      },
    },
    reaction: { status: () => ({ active: null }) },
    performance: { status: () => ({ active: null }) },
    drawer: {
      addDrawerButton: (button: Button) => buttons.set(button.key, button),
      setDrawerButtonState() {},
    },
    lifecycle: {
      onClose(handler: () => void) {
        close = handler
      },
    },
  }
  const press = (key: string, value?: string) => buttons.get(`weather-${key}`)?.callback(robot, value)
  const report = async (index: number) => {
    const { reply, region } = requests[index]
    const now = realNow()
    reply({ status: 'ok', region, now, fetchedAt: now, rain: 90, low: 5, high: 12 })
    await Promise.resolve()
  }
  try {
    Timer.reset()
    resetModules()
    resetPreference()
    globalThis.trace = () => undefined
    service.request = (action, { region }) => {
      assert.equal(action, 'weather')
      return new Promise((reply) => requests.push({ region, reply }))
    }
    const companion = { greetingOnBoot: false, idleReactions: false, quietHours: false }
    installCompanion(robot, { config: { companion, tts: { type: 'stackchan-voice' } } })
    press('check')
    press('region', 'tokyo')
    assert.equal(requests.length, 0)
    press('check')
    press('region', 'osaka')
    press('check')
    const cities = requests.map((request) => request.region)
    assert.deepEqual(cities, ['tokyo', 'osaka'])
    await report(1)
    await report(0)
    assert.equal(effects.size, 1)
    assert.match([...effects][0].text, /weather\.osaka.*JST[\s\S]*weather\.rain/)
    assert.equal(speech.length, 0)
    press('speak')
    press('check')
    await report(2)
    assert.deepEqual(speech, ['weather.rain'])
    companion.quietHours = true
    Date.now = () => 0
    press('check')
    await report(3)
    assert.match([...effects][0].text, /weather\.rain/)
    assert.equal(speech.length, 1, 'unsynced quiet hours should suppress speech but keep the advice')
    Date.now = realNow
    companion.quietHours = false
    press('check')
    controller.companionIdle = false
    Timer.advance(200)
    await report(4)
    assert.equal(effects.size, 0)
    assert.equal(speech.length, 1)
  } finally {
    close?.()
    Date.now = realNow
    service.request = previous
    globalThis.trace = originalTrace
    resetPreference()
    Timer.reset()
  }
})
