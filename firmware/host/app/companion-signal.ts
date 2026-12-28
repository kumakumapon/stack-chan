import type { StackchanAppBehavior } from 'app-behavior'
import { SignalRecorder, type TouchMemory } from 'companion-memory'
import { SpeechBalloon } from 'effects/speech-balloon'
import { localize } from 'localization'
import { createMemoryGameScheduler } from 'memory-game'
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
  let recorder: SignalRecorder | undefined
  let game: RhythmGame | undefined
  let balloon: UIEffect | undefined
  let watch: ReturnType<typeof Timer.set> | undefined
  let tone: { cancel(): void } | undefined
  let nod: { cancel(): boolean } | undefined
  let nextRequest = 0
  let nextInvite = monotonicNow() + 900000
  const active = () => !!(recorder || game)
  const ready = () => available(!!tone) && !quiet()
  const cancel = () => {
    recorder = undefined
    game?.close()
    game = undefined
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
  const select = (name: string, value?: string) => {
    cancel()
    robot.ui.closeDrawer()
    prepare()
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
