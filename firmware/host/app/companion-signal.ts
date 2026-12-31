import type { StackchanAppBehavior } from 'app-behavior'
import { SignalRecorder, type TouchMemory } from 'companion-memory'
import { Claps } from 'companion-sound'
import { SpeechBalloon } from 'effects/speech-balloon'
import { localize } from 'localization'
import { createMemoryGameScheduler } from 'memory-game'
import Modules from 'modules'
import { monotonicNow } from 'monotonic-clock'
import type { Content as UIEffect } from 'piu/MC'
import { RHYTHM_TAP_MAX_DURATION, RhythmGame } from 'rhythm-game'
import Timer from 'timer'

type StackchanContext = Parameters<NonNullable<StackchanAppBehavior['onContextCreated']>>[0]

/** An exchange owns only its temporary effect, timer and short tones. */
export function installSignal(
  robot: StackchanContext,
  memory: TouchMemory,
  available: (ownTone: boolean, ownNod?: boolean) => boolean,
  quiet: () => boolean,
  prepare: () => void,
) {
  type Input = { start(): void; stop(): void }
  let microphone: Input | undefined
  let claps: Claps | undefined
  let recorder: SignalRecorder | undefined
  let game: RhythmGame | undefined
  let balloon: UIEffect | undefined
  let watch: ReturnType<typeof Timer.set> | undefined
  let tone: { cancel(): void } | undefined
  let nod: { cancel(): boolean } | undefined
  let nextRequest = 0
  let nextInvite = monotonicNow() + 900000
  const active = () => !!(recorder || game || claps)
  const ready = () => available(!!tone) && !quiet()
  const cancel = () => {
    claps = undefined
    const input = microphone
    microphone = undefined
    try {
      input?.stop()
    } catch {
      trace('[companion] microphone close failed\n')
    }
    recorder = undefined
    game?.close()
    game = undefined
    tone?.cancel()
    tone = undefined
    nod?.cancel()
    nod = undefined
    if (watch) Timer.clear(watch)
    watch = undefined
    if (balloon) robot.ui.removeEffect(balloon)
    balloon = undefined
  }
  const show = (text: string) => {
    if (balloon) {
      const behavior = balloon.behavior as { setText(content: UIEffect, text: string): void }
      behavior.setText(balloon, text)
    } else {
      balloon = new SpeechBalloon({ text })
      robot.ui.addEffect(balloon)
    }
  }
  const notice = (key: string, text = localize(key)) => {
    cancel()
    show(text)
    const until = monotonicNow() + 2500
    watch = Timer.repeat(() => {
      if (monotonicNow() >= until || !available(false, !!nod || key === 'touch.more')) cancel()
    }, 100)
  }
  const progress = (key: string, count: number, beats: number) => show(localize(key) + ' ' + count + '/' + beats)
  const startWatch = () => {
    nextInvite = monotonicNow() + 900000
    watch = Timer.repeat(() => {
      if (!ready()) cancel()
      else if (recorder?.expired(monotonicNow())) notice('signal.retry')
    }, 80)
  }
  const play = (saved = false) => {
    cancel()
    if (!memory.pattern.length) return notice('signal.empty')
    startWatch()
    game = new RhythmGame({
      pattern: memory.pattern,
      now: monotonicNow,
      schedule: createMemoryGameScheduler(Timer),
      tone() {
        if (!ready()) return undefined
        const sound = robot.audio.toneOwned?.(880, 90)
        if (!sound) return undefined
        tone = sound
        void sound.done.then(() => {
          if (tone === sound) tone = undefined
        })
        return () => {
          tone = undefined
          sound.cancel()
        }
      },
    })
    game.subscribe(({ phase, cue, matched, beats, reason }) => {
      if (phase === 'showing') progress(saved ? 'signal.saved' : 'signal.show', cue, beats)
      else if (phase === 'input') progress('signal.reply', matched, beats)
      else if (phase === 'complete') {
        memory.learn('active', monotonicNow())
        notice('signal.match')
        const result = robot.reaction.playOwned?.('yes', { intensity: 0.3 })
        if (result?.ok) nod = result
      } else if (phase === 'lost') {
        if (reason === 'timeout') cancel()
        else notice('rhythm.phase.lost')
      }
    })
    game.start()
  }
  const radioBusy = () => {
    const state = robot.audio.webRadio?.state
    return state && state !== 'idle' && state !== 'error'
  }
  const listen = (level: string) => {
    if (radioBusy()) return notice('clap.busy')
    const detector = new Claps(level)
    const beats = detector.beats
    claps = detector
    let failed = false
    let received = false
    let count = 0
    let next = 0
    let replay = 0
    const until = monotonicNow() + 20000
    const update = () => {
      if (claps !== detector) return
      if (!available(!!tone, !!nod) || quiet() || radioBusy()) return cancel()
      const now = monotonicNow()
      if (microphone) {
        if (failed) return notice('clap.error')
        if (!detector.done) {
          if (now >= until) return notice(received ? 'clap.timeout' : 'clap.error')
          if (beats.length !== count) {
            count = beats.length
            show(`${localize('clap.listening')} ${count}`)
          }
          return
        }
        // Release capture before the first reply, even when speakers are muted.
        try {
          microphone.stop()
        } catch {
          return notice('clap.error')
        }
        microphone = undefined
        replay = now
      }
      if (next === beats.length) {
        if (now - replay >= beats[next - 1].at - beats[0].at + 1200) cancel()
        return
      }
      const beat = beats[next]
      if (now - replay < beat.at - beats[0].at) return
      progress('clap.reply', ++next, beats.length)
      const sound = robot.audio.toneOwned?.(beat.strong ? 990 : 660, 80)
      if (sound) {
        tone = sound
        void sound.done.then(() => {
          if (sound === tone) tone = undefined
        })
      }
      if (next === beats.length) {
        const result = robot.reaction.playOwned?.(beat.strong ? 'wink' : 'yes', { intensity: 0.25 })
        if (result?.ok) nod = result
      }
    }
    try {
      const create = Modules.importNow('stackchan-gateway-microphone') as (
        send: (value: string) => void,
        error: () => void,
        local: (bytes: Uint8Array) => void,
      ) => Input
      microphone = create(
        () => undefined,
        () => {
          failed = true
        },
        (bytes) => {
          if (claps !== detector || !microphone || detector.done) return
          received = true
          detector.push(bytes)
        },
      )
      show(localize('clap.listening'))
      microphone.start()
      watch = Timer.repeat(update, 20)
    } catch {
      notice('clap.error')
    }
  }
  const select = (name: string, value?: string) => {
    cancel()
    robot.ui.closeDrawer()
    prepare()
    if (name === 'clap' && value === 'stop') return
    if (!available(false)) return
    if (value === 'check') return notice('touch.' + (memory.favorite ?? 'none'))
    if (value === 'reset' || value === 'clear') {
      const ok = value === 'reset' ? memory.reset() : memory.teach([])
      return notice(ok ? 'signal.reset' : 'signal.error')
    }
    if (name === 'personality' && value) {
      if (value !== 'status' && !memory.configure(value)) return notice('signal.error')
      const personality = localize('personality.' + memory.personality)
      const mood = localize('mood.' + memory.mood(monotonicNow()))
      return notice('personality.title', `${personality} / ${mood}`)
    }
    if (quiet()) return notice('signal.rest')
    if (name === 'clap' && value) return listen(value)
    if (value === 'play') return play()
    if (value !== '3' && value !== '4' && value !== '5') return
    recorder = new SignalRecorder(Number(value), monotonicNow())
    progress('signal.teach', 0, recorder.beats)
    startWatch()
  }
  for (const [name, actions] of [
    ['signal', ['play', '3', '4', '5', 'clear']],
    ['touch', ['check', 'reset']],
    ['personality', ['status', 'auto', 'sweet', 'active', 'calm', 'curious', 'forget']],
    ['clap', ['normal', 'high', 'low', 'stop']],
  ] as const)
    robot.drawer.addDrawerButton({
      key: 'companion-' + name,
      group: '遊ぶ',
      label: localize(name + '.title'),
      kind: 'choice',
      options: actions.map((value) => ({ value, label: localize(name + '.' + value) })),
      callback: (_target, value) => select(name, value),
    })
  return {
    active,
    cancel,
    notice,
    more() {
      const now = monotonicNow()
      if (active() || quiet() || now < nextRequest || !available(false, true)) return
      nextRequest = now + 30000
      notice('touch.more')
      trace('[companion] more please\n')
    },
    invite() {
      if (!memory.pattern.length || monotonicNow() < nextInvite || !ready() || Math.random() >= 0.2) return false
      prepare()
      play()
      return true
    },
    touch(event: { gesture: string; tap?: { durationMs: number; maxMovement: number } }) {
      if (!active()) {
        if (balloon && event.gesture === 'press') cancel()
        return false
      }
      if (claps) {
        if (event.gesture === 'press') cancel()
        return true
      }
      if (!ready()) {
        cancel()
        return true
      }
      if (event.gesture !== 'release' || !event.tap) return true
      const { durationMs, maxMovement } = event.tap
      if (!(durationMs >= 0 && durationMs <= RHYTHM_TAP_MAX_DURATION && maxMovement >= 0 && maxMovement <= 15))
        return true
      const now = monotonicNow()
      const at = now - durationMs
      if (recorder) {
        const result = recorder.expired(now) ? 'invalid' : recorder.tap(at)
        if (result === 'invalid') notice('signal.retry')
        else if (result === 'done') {
          if (memory.teach(recorder.pattern)) play(true)
          else notice('signal.error')
        } else progress('signal.teach', recorder.count, recorder.beats)
      } else game?.tap(at)
      return true
    },
  }
}
