import type { StackchanAppBehavior } from 'app-behavior'
import { createCompanionBattery } from 'companion-battery'
import { carryState } from 'companion-carry'
import { isCompanionIdleSuppressed } from 'companion-idle'
import { CompanionInteraction } from 'companion-interaction'
import { TouchMemory } from 'companion-memory'
import { installSignal } from 'companion-signal'
import {
  DEFAULT_QUIET_END_MINUTE,
  DEFAULT_QUIET_START_MINUTE,
  dayPeriod,
  isClockSynced,
  isQuietHours,
  normalizeQuietMinute,
} from 'companion-time'
import { installWeather } from 'companion-weather'
import { localize } from 'localization'
import Modules from 'modules'
import { monotonicNow } from 'monotonic-clock'
import type { PerformanceName } from 'performance-types'
import Preference from 'preference'
import { isReactionName, REACTION_NAMES, type ReactionName } from 'reaction-types'
import Timer from 'timer'
import { getTimezonePreset } from 'timezone-model'

/** Character actions and touch play, coordinated with conversation and legacy petting. */
export function installCompanion(
  robot: Parameters<NonNullable<StackchanAppBehavior['onContextCreated']>>[0],
  options: Parameters<NonNullable<StackchanAppBehavior['onContextCreated']>>[1],
) {
  const carry = carryState(robot)
  const settings = options?.config?.companion ?? {}
  const remote = robot.conversation.remoteSession
  const controller = (
    robot.ui.application as
      | {
          behavior?: {
            readonly companionIdle?: boolean
            onCompanionTap?: () => void
            onCompanionPetting?: () => boolean | 'favorite'
            onCompanionSignal?: () => boolean
            onCompanionMotion?: () => boolean
            launchMiniApp?: (id: string) => boolean
          }
        }
      | undefined
  )?.behavior
  const timeContext = () => {
    const epochMs = Date.now()
    if (!isClockSynced(epochMs)) return undefined
    const utcOffsetMinutes = getTimezonePreset(options?.config?.time?.timezone).offsetMinutes
    const quiet =
      (settings.quietHours === 1 || settings.quietHours === true) &&
      isQuietHours({
        epochMs,
        utcOffsetMinutes,
        startMinute: normalizeQuietMinute(settings.quietStart, DEFAULT_QUIET_START_MINUTE),
        endMinute: normalizeQuietMinute(settings.quietEnd, DEFAULT_QUIET_END_MINUTE),
      })
    return { period: dayPeriod(epochMs, utcOffsetMinutes), quiet }
  }
  let closed = false
  let lastAction = Date.now()
  let lastIdle = ''
  let noticeBalloon = false // true only while our own low-battery balloon is on screen
  let interaction: CompanionInteraction | undefined
  const memory = new TouchMemory({
    get: () => Preference.get('sc_touch', 'state'),
    set: (value) => Preference.set('sc_touch', 'state', value),
  })
  const busyReason = (allowReaction = false, ownTone = false) => {
    if (closed) return 'closed'
    if (controller?.companionIdle === false) return 'screen'
    if (Modules.has('mod')) return 'mod'
    if (!ownTone && robot.audio.isActive) return 'audio'
    if (!allowReaction && robot.reaction.status().active) return 'reaction'
    if (robot.performance.status().active) return 'performance'
    if (remote && remote.state !== 'standby' && remote.state !== 'blocked') return 'conversation'
    return ''
  }
  const isFree = (allowReaction = false, ownTone = false) => !busyReason(allowReaction, ownTone)
  const canInteract = () =>
    !isCompanionIdleSuppressed(robot) && !battery?.isLow() && remote?.activationState !== 'active'
  const signal = installSignal(
    robot,
    memory,
    (ownTone, allowReaction) =>
      !carry.held &&
      isFree(allowReaction, ownTone) &&
      canInteract() &&
      (allowReaction || !interaction?.reserved) &&
      !noticeBalloon,
    () => timeContext()?.quiet === true,
    () => {
      carry.stopTracking?.()
      interaction?.cancel()
      lastAction = Date.now()
    },
  )
  let cuddle: { cancel(): boolean } | undefined
  const stopCuddle = () => {
    cuddle?.cancel()
    cuddle = undefined
  }
  const wake = () => {
    stopCuddle()
    carry.wake()
  }
  const respond = (name: ReactionName) => {
    const result = robot.reaction.playOwned?.(name)
    if (result?.ok) cuddle = result
  }
  const play = (name: PerformanceName) => {
    wake()
    carry.stopTracking?.()
    signal.cancel()
    lastAction = Date.now()
    if (remote?.activationState === 'active') remote.deactivate()
    robot.ui.closeDrawer()
    robot.ui.showFace()
    const result = robot.performance.play(name)
    if (!result.ok) trace('[companion] performance refused\n')
  }
  for (const [name, label] of [
    ['greeting', '挨拶'],
    ['sing-twinkle', '歌う'],
    ['happy-dance', '踊る'],
    ['cheer', '応援'],
    ['morning-stretch', '朝の体操'],
    ['curiosity-tour', '探検'],
    ['celebrate', 'お祝い'],
    ['shy-hello', '照れながら挨拶'],
    ['thinking-hard', 'ひらめき'],
    ['sleepy-bedtime', 'おやすみ'],
    ['thank-you', 'ありがとう'],
    ['goodbye', 'またね'],
  ] as const)
    robot.drawer.addDrawerButton({ key: `companion-${name}`, label, group: '遊ぶ', callback: () => play(name) })
  const reactionLabels: Record<ReactionName, string> = {
    yes: 'うん',
    no: 'いやいや',
    greeting: '挨拶',
    thinking: '考える',
    delighted: '大喜び',
    'sleepy-yawn': 'あくび',
    success: '成功',
    failure: 'しょんぼり',
    surprised: 'びっくり',
    curious: '好奇心',
    shy: '照れる',
    laugh: '笑う',
    wink: 'ウインク',
    love: '大好き',
    proud: '得意げ',
    worried: '心配',
    apologize: 'ごめんね',
    relieved: 'ほっとする',
    listening: '耳を傾ける',
    'look-around': 'きょろきょろ',
    stretch: '伸び',
    doze: 'うとうと',
    'wake-up': '目覚める',
    goodbye: 'またね',
    'head-hello': '気づいたよ',
    'nose-boop': 'つんつん',
    tickled: 'くすぐったい',
    'head-cuddle': '甘える',
    'look-touch-left': '左を気にする',
    'look-touch-right': '右を気にする',
    'happy-sparkle': 'きらきら喜ぶ',
    bashful: 'はにかむ',
    'look-up': '上を見る',
    'look-down': '下を見る',
  }
  robot.drawer.addDrawerButton({
    key: 'companion-reaction',
    label: 'リアクション',
    group: '遊ぶ',
    kind: 'choice',
    value: 'greeting',
    options: REACTION_NAMES.map((name) => ({ value: name, label: reactionLabels[name] })),
    callback: (_target, value) => {
      if (!isReactionName(value)) return
      wake()
      carry.stopTracking?.()
      signal.cancel()
      lastAction = Date.now()
      if (remote?.activationState === 'active') remote.deactivate()
      robot.performance.cancel()
      robot.ui.closeDrawer()
      robot.ui.showFace()
      robot.reaction.play(value)
    },
  })
  // Play-pack Mini Apps are referenced by id only. Targets that leave them out
  // (the classic 4 MB M5Stack) exclude their UI modules together with the host,
  // which Modules.has reports; play-pack.architecture.ts keeps that removal whole.
  const playable = (module: string) => controller?.launchMiniApp !== undefined && Modules.has(module)
  const launch = (id: string) => {
    carry.stopTracking?.()
    signal.cancel()
    lastAction = Date.now()
    interaction?.cancel()
    wake()
    robot.ui.closeDrawer()
    if (controller?.launchMiniApp?.(id)) memory.learn('curious', monotonicNow())
  }
  robot.drawer.addDrawerButton({
    key: 'companion-janken',
    label: 'じゃんけん',
    group: '遊ぶ',
    callback: () => {
      // Without the game, keep the original hand-sign animation.
      if (playable('janken-mini-app')) launch('stackchan.janken')
      else {
        lastAction = Date.now()
        robot.ui.closeDrawer()
        robot.ui.setHandAnimation('rock-paper-scissors')
      }
    },
  })
  if (playable('fortune-mini-app'))
    robot.drawer.addDrawerButton({
      key: 'companion-fortune',
      label: 'おみくじ',
      group: '遊ぶ',
      callback: () => {
        launch('stackchan.fortune')
      },
    })
  const start = () => {
    wake()
    carry.stopTracking?.()
    signal.cancel()
    interaction?.cancel()
    lastAction = Date.now()
    robot.performance.cancel()
    robot.reaction.cancel()
    robot.ui.closeDrawer()
    robot.ui.showFace()
    if (!remote) {
      robot.showBalloon('会話はWeb設定でGatewayまたはUSBを選んでね')
      return
    }
    if (remote.activationState === 'active') remote.deactivate()
    remote.activate()
    remote.requestStart()
  }
  robot.drawer.addDrawerButton({ key: 'companion-start', label: '会話を開始', group: '会話', callback: start })
  robot.drawer.addDrawerButton({
    key: 'companion-stop',
    label: '会話を停止',
    group: '会話',
    callback: () => {
      lastAction = Date.now()
      remote?.deactivate()
      robot.ui.closeDrawer()
    },
  })
  if (controller)
    controller.onCompanionTap = () => {
      wake()
      carry.stopTracking?.()
      signal.cancel()
      lastAction = Date.now()
      if (remote) {
        if (remote.activationState === 'active' && remote.state !== 'standby' && remote.state !== 'blocked') {
          if (remote.interrupt && (remote.state === 'speaking' || remote.state === 'recognizing')) remote.interrupt()
          else remote.deactivate()
        } else start()
      } else interaction?.faceTap()
    }
  const unsubscribe = remote?.subscribe((state, error) => {
    wake()
    carry.stopTracking?.()
    signal.cancel()
    interaction?.cancel()
    lastAction = Date.now()
    noticeBalloon = false
    if (state === 'standby') {
      robot.hideBalloon()
      return
    }
    if (state === 'blocked') robot.showBalloon(error ?? '会話に接続できません')
    else
      robot.showBalloon(
        { connecting: '接続中…', listening: 'きいているよ', recognizing: '考え中…', speaking: 'おはなし中' }[state],
      )
    if (!robot.performance.status().active && !robot.reaction.status().active) {
      if (state === 'recognizing') robot.reaction.play('thinking', { intensity: 0.25 })
      if (state === 'blocked') robot.reaction.play('failure', { intensity: 0.25 })
    }
  })
  const boot = Timer.set(() => {
    if (carry.held) return
    if (carry.stopTracking) return
    if (settings.greetingOnBoot !== 0 && settings.greetingOnBoot !== false && !signal.active() && isFree()) {
      // Without a synced clock keep the original greeting path (no retry).
      const time = timeContext()
      if (time?.quiet) {
        robot.reaction.play('greeting', { intensity: 0.1 })
        return
      }
      if (time) {
        const intensity = time.period === 'morning' ? 0.4 : time.period === 'day' ? 0.3 : 0.2
        if ((options?.config?.tts?.type ?? 'local') === 'local') robot.reaction.play('greeting', { intensity })
        else play('greeting')
        return
      }
      // Legacy local TTS accepts resource keys, not arbitrary Japanese text.
      // Targets without a synthesizer still greet visibly without missing-resource errors.
      if ((options?.config?.tts?.type ?? 'local') === 'local') robot.reaction.play('greeting', { intensity: 0.3 })
      else play('greeting')
    }
  }, 800)
  let idle: ReturnType<typeof Timer.set> | undefined
  const removeTouch = robot.touchPanel?.subscribe((event) => {
    lastAction = Date.now()
    if (carry.held) {
      if (event.gesture === 'press') {
        wake()
        if (isFree() && canInteract()) respond('head-cuddle')
      }
      return
    }
    if (!signal.touch(event)) interaction?.touch(event)
  })
  const loadBatteryReader = (): (() => number | undefined) | undefined => {
    if (settings.lowBatteryNotice === 0 || settings.lowBatteryNotice === false) return undefined
    if (!Modules.has('battery-status')) return undefined
    try {
      return Modules.importNow('battery-status') as () => number | undefined
    } catch (error) {
      trace(`[companion] battery status unavailable: ${String(error)}
`)
      return undefined
    }
  }
  let noticeTimer: ReturnType<typeof Timer.set> | undefined
  const battery = createCompanionBattery({
    readLevel: loadBatteryReader(),
    timer: Timer,
    onLow: () => {
      wake()
      carry.stopTracking?.()
      signal.cancel()
      if (!isFree() || (remote && remote.state !== 'standby')) return false
      robot.reaction.play('sleepy-yawn', { intensity: 0.2 })
      robot.showBalloon(localize('companion.lowBattery'))
      noticeBalloon = true
      if (noticeTimer) Timer.clear(noticeTimer)
      noticeTimer = Timer.set(() => {
        noticeTimer = undefined
        if (noticeBalloon) robot.hideBalloon()
        noticeBalloon = false
      }, 5000)
      return true
    },
  })
  const weather = Modules.has('mod')
    ? undefined
    : installWeather(
        robot,
        (ownReaction, speaking) =>
          isFree(ownReaction, speaking) &&
          canInteract() &&
          !carry.held &&
          !carry.stopTracking &&
          !signal.active() &&
          !interaction?.reserved &&
          !noticeBalloon,
        () => timeContext()?.quiet ?? (settings.quietHours === 1 || settings.quietHours === true),
        (options?.config?.tts?.type ?? 'local') !== 'local',
      )
  interaction = new CompanionInteraction({
    triple: weather?.triple,
    memory,
    more: signal.more,
    now: monotonicNow,
    available: () => !carry.held && !signal.active() && isFree(true) && canInteract(),
    intensity: () => (timeContext()?.quiet ? 0 : 0.25),
    timer: {
      set: (callback, delay) => Timer.set(callback, delay),
      clear: (handle) => Timer.clear(handle as ReturnType<typeof Timer.set>),
    },
    reaction: robot.reaction,
    trace: (message) => trace(message),
  })
  if (controller) {
    // Preserve existing MOD-owned petting/IMU behavior. Additional touch play
    // stays out of MODs, conversations and Mini Apps.
    controller.onCompanionSignal = signal.active
    controller.onCompanionMotion = () =>
      !carry.held && !signal.active() && (Modules.has('mod') || interaction?.reserveLegacy() === true)
    controller.onCompanionPetting = () => {
      if (carry.held || signal.active()) return false
      if (Modules.has('mod')) return true
      if (!interaction?.reserveLegacy()) return false
      const now = monotonicNow()
      const special = memory.special('pet', now)
      memory.record('pet', now)
      if (special) signal.more()
      return special ? 'favorite' : true
    }
  }
  const imu = robot.imu
  if (imu && !Modules.has('mod')) {
    robot.drawer.addDrawerButton({
      key: 'companion-carry',
      group: '遊ぶ',
      label: localize('carry.title'),
      kind: 'toggle',
      initialState: memory.carry,
      callback: () => {
        if (memory.setCarry(!memory.carry)) {
          stopCuddle()
          carry.reset()
        } else signal.notice('signal.error')
        robot.drawer.setDrawerButtonState('companion-carry', memory.carry)
      },
    })
    // Count each carry once. Rocking to sleep takes precedence over a plain cuddle.
    let pendingCuddle = false
    imu.onSample = (sample) => {
      if (closed || !memory.carry) return
      const change = carry.update(sample.accelerometer, monotonicNow())
      if (cuddle && (change || !isFree(true) || !canInteract())) stopCuddle()
      if (cuddle && !robot.reaction.status().active) cuddle = undefined
      if (change === 'lift') {
        pendingCuddle = false
        // Lock precedes cancellation so restoring a previous gesture cannot move the neck.
        carry.stopTracking?.()
        signal.cancel()
        interaction?.cancel()
        carry.onLift?.()
      }
      if (!change && !carry.sleeping) return
      const ready = isFree() && canInteract() && !noticeBalloon
      if (!ready) wake()
      if (!change || (change === 'sleep' && !carry.sleeping)) return
      lastAction = Date.now()
      trace(`[carry] ${change}\n`)
      if (!ready) return
      if (change === 'lift') pendingCuddle = true
      if (change === 'sleep') {
        pendingCuddle = false
        memory.learn('calm', monotonicNow())
      }
      if (change === 'land' && pendingCuddle) memory.learn('sweet', monotonicNow())
      if (timeContext()?.quiet) return
      if (change === 'lift') respond('head-cuddle')
      if (change === 'land') respond('happy-sparkle')
    }
  }
  // Low battery stretches idle gaps and keeps only the calmest reaction.
  const getIdlePlan = () =>
    battery?.isLow()
      ? { gapScale: 3, candidates: ['sleepy-yawn'] as const }
      : {
          gapScale: 1,
          candidates: [
            'yes',
            'thinking',
            'sleepy-yawn',
            'curious',
            'shy',
            'wink',
            'relieved',
            'listening',
            'look-around',
            'stretch',
            'doze',
          ] as const,
        }
  const logIdle = (message: string) => {
    if (typeof trace === 'function') trace(message)
  }
  const schedule = () => {
    const delay = getIdlePlan().gapScale * (30000 + Math.floor(Math.random() * 60000))
    logIdle(`[idle] scheduled ms=${delay} low=${!!battery?.isLow()}\n`)
    idle = Timer.set(() => {
      const blocked = () => {
        if (settings.idleReactions === 0 || settings.idleReactions === false) return 'disabled'
        if (isCompanionIdleSuppressed(robot)) return 'suppressed'
        if (Date.now() - lastAction < 30000) return 'recent'
        if (carry.held) return 'held'
        if (carry.stopTracking) return 'camera'
        if (weather?.active()) return 'weather'
        if (signal.active()) return 'signal'
        const busy = busyReason()
        if (busy) return busy
        if (signal.invite()) return 'invite'
        return ''
      }
      const reason = blocked()
      logIdle(`[idle] fired held=${carry.held} low=${!!battery?.isLow()} skip=${reason || 'none'}\n`)
      if (!reason) {
        const quiet = timeContext()?.quiet === true
        const { candidates } = getIdlePlan()
        const fresh = candidates.filter((name) => name !== lastIdle)
        // Quiet hours keep only the calmest reaction; low battery already narrows the candidates.
        const names = quiet ? (['sleepy-yawn'] as const) : fresh.length > 0 ? fresh : candidates
        const name = memory.choose(names, monotonicNow(), Math.random())
        lastIdle = name
        lastAction = Date.now()
        const result = robot.reaction.play(name, { intensity: quiet ? 0.1 : 0.2 })
        logIdle(`[idle] selected=${name} result=${result?.ok === false ? result.error : 'ok'}\n`)
      }
      if (!closed) schedule()
    }, delay)
  }
  schedule()
  robot.lifecycle.onClose?.(() => {
    closed = true
    if (imu && !Modules.has('mod')) imu.onSample = undefined
    stopCuddle()
    carry.reset()
    carry.onLift = undefined
    carry.stopTracking?.()
    signal.cancel()
    memory.flush()
    weather?.cancel()
    interaction?.close()
    Timer.clear(boot)
    if (idle) Timer.clear(idle)
    battery?.close()
    if (noticeTimer) Timer.clear(noticeTimer)
    unsubscribe?.()
    removeTouch?.()
    if (controller) {
      controller.onCompanionTap = undefined
      controller.onCompanionPetting = undefined
      controller.onCompanionSignal = undefined
      controller.onCompanionMotion = undefined
    }
  })

  return (greeting: boolean) =>
    isFree(greeting && robot.reaction.status().active === 'happy-sparkle') &&
    canInteract() &&
    !carry.held &&
    !signal.active() &&
    !interaction?.reserved &&
    !noticeBalloon &&
    !timeContext()?.quiet
}
