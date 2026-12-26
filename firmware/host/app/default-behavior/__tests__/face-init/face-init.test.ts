import { onContextCreated } from 'app-default-behavior/on-context-created'
import { Emotion, EmotionNames } from 'face-state'
import { PERFORMANCE_NAMES } from 'performance-types'
import { REACTION_NAMES } from 'reaction-types'
import { assert, equal } from 'testing/assert'

trace('=== default-mod face init test ===\n')

// The manifest uses the WASM firmware's 512-slot stack budget. The simulator's
// default 384 slots are too small for the full menu and face initialization.

type RegisteredButton = {
  group?: string
  key?: string
  label?: string
  kind?: string
  initialState?: boolean
  value?: string
  options?: { value?: string; label?: string }[]
  callback?: (target: unknown, value?: string) => Promise<void> | void
}

const buttons: RegisteredButton[] = []
const playedReactions: string[] = []
const playedPerformances: string[] = []
const drawerStates: [string, boolean][] = []
const events: [string, unknown][] = []
const emotions: unknown[] = []
const effects: unknown[] = []
const faces: unknown[] = []
const selectedHandAnimations: string[] = []
const colors: [string, number, number, number][] = []
const speechRequests: string[] = []
const balloonMessages: string[] = []
const torqueRequests: boolean[] = []
let servoFailure: Error | undefined
let drawerCloseCount = 0
type TouchPanelTestEvent = {
  gesture: 'forwardSwipe' | 'backwardSwipe'
  position: number
  intensity: number
  ticks: number
}
const touchPanel: {
  listener?: (event: TouchPanelTestEvent) => void
  subscribe: (listener: (event: TouchPanelTestEvent) => void) => () => void
} = {
  subscribe(listener) {
    touchPanel.listener = listener
    return () => {
      if (touchPanel.listener === listener) touchPanel.listener = undefined
    }
  },
}

const robot = {
  conversation: {},
  reaction: {
    status: () => ({ active: null }),
    cancel: () => true,
    play: (name: string) => {
      playedReactions.push(name)
      return { ok: true }
    },
  },
  performance: {
    status: () => ({ active: null }),
    cancel: () => true,
    play: (name: string) => {
      playedPerformances.push(name)
      return { ok: true }
    },
  },
  lifecycle: {},
  audio: {
    say: (text: string) => {
      speechRequests.push(text)
      return Promise.resolve({})
    },
  },
  drawer: {
    addDrawerButton: (button: RegisteredButton) => {
      buttons.push(button)
    },
    setDrawerButtonState: (key: string, active: boolean) => {
      drawerStates.push([key, active])
    },
  },
  ui: {
    application: {
      distribute: (event: string, payload: unknown) => {
        events.push([event, payload])
      },
    },
    addEffect: (effect: unknown) => {
      effects.push(effect)
    },
    removeEffect: () => {},
    setFace: (face: unknown) => {
      faces.push(face)
    },
    setHandAnimation: (animation: string) => {
      selectedHandAnimations.push(animation)
    },
    showFace: () => {},
    closeDrawer: () => {
      drawerCloseCount += 1
    },
  },
  led: {},
  button: {
    a: null,
    b: null,
    c: null,
  },
  camera: {
    available: false,
  },
  touchPanel,
  pose: {
    body: {
      position: { x: 0, y: 0, z: 0 },
      rotation: { y: 0, p: 0, r: 0 },
    },
  },
  lookAway: () => {},
  lookAt: () => {},
  setPose: () => (servoFailure ? Promise.reject(servoFailure) : Promise.resolve()),
  setTorque: (enabled: boolean) => {
    torqueRequests.push(enabled)
    return servoFailure ? Promise.reject(servoFailure) : Promise.resolve()
  },
  showBalloon: (message: string) => {
    balloonMessages.push(message)
  },
  hideBalloon: () => {},
  setEmotion: (emotion: unknown) => {
    emotions.push(emotion)
  },
  setColor: (key: string, r: number, g: number, b: number) => {
    colors.push([key, r, g, b])
  },
}

if (!onContextCreated) {
  throw new Error('onContextCreated is not defined')
}
try {
  onContextCreated(robot as never, {
    config: {
      wifi: {},
      driver: {},
      ui: {},
      tts: {},
      ai: {},
      led: {},
      companion: { greetingOnBoot: false, idleReactions: false },
    },
  })
} catch (error) {
  const message = error && typeof error === 'object' && 'message' in error ? error.message : error
  trace(`onContextCreated error: ${message}\n`)
  throw error
}

const faceButton = buttons.find((button) => button.key === 'toggleFace')
equal(faceButton?.key, 'toggleFace', 'toggleFace button should be registered')
equal(faceButton?.kind, 'choice', 'face selection should use an option menu')
equal(faceButton?.value, 'simple', 'face selection should expose its current value')
equal(faceButton?.options?.length, 3, 'face selection should expose every mode')
equal(drawerStates.length, 0, 'choice controls should not masquerade as binary toggles')
equal(events[0]?.[0], 'onFaceMode', 'initial face mode should be distributed')
equal(events[0]?.[1], 'simple', 'initial face mode should be simple')
const emotionButton = buttons.find((button) => button.key === 'cycleEmotion')
equal(emotionButton?.options?.length, EmotionNames.length, 'every emotion should be selectable on the device')
for (const name of EmotionNames) {
  emotionButton?.callback?.(robot, String(Emotion[name]))
  equal(emotions[emotions.length - 1], Emotion[name], `${name} should reach the face context`)
}
const beforeInvalidEmotion = emotions.length
emotionButton?.callback?.(robot, '999')
equal(emotions.length, beforeInvalidEmotion, 'unknown emotions should be ignored')
const handsButton = buttons.find((button) => button.key === 'handAnimation')
equal(handsButton?.kind, 'choice', 'hands should be exposed as a hierarchical option menu')
equal(handsButton?.value, 'none', 'hands should start with no animation')
equal(handsButton?.options?.length, 4, 'hands should expose every animation mode')
equal(handsButton?.options?.[0]?.label, '無し', 'the first hand option should hide the hands')
equal(handsButton?.options?.[1]?.label, 'グーチョキパー', 'the hand menu should expose rock-paper-scissors')
equal(handsButton?.options?.[2]?.label, '拍手', 'the hand menu should expose clapping')
equal(handsButton?.options?.[3]?.label, '考え中', 'the hand menu should expose thinking')
equal(selectedHandAnimations[0], 'none', 'hands should initially be hidden through the typed UI API')
const handAnimations = ['none', 'rock-paper-scissors', 'clap', 'thinking'] as const
const drawerCloseCountBeforeHandSelections = drawerCloseCount
for (const animation of handAnimations) {
  const selectionCount = selectedHandAnimations.length
  handsButton?.callback?.(robot, animation)
  equal(selectedHandAnimations[selectionCount], animation, `${animation} should use the typed hand animation API`)
}
equal(
  drawerCloseCount - drawerCloseCountBeforeHandSelections,
  handAnimations.length,
  'hand animation choices should close the drawer so the result is visible',
)
const selectionCountBeforeInvalidAnimation = selectedHandAnimations.length
handsButton?.callback?.(robot, 'moonwalk')
equal(selectedHandAnimations.length, selectionCountBeforeInvalidAnimation, 'unknown hand animations should be ignored')
equal(drawerStates.length, 0, 'hand choices should not masquerade as binary toggles')

const signalButton = buttons.find((button) => button.key === 'companion-signal')
const favoriteButton = buttons.find((button) => button.key === 'companion-touch')
equal(signalButton?.group, '遊ぶ', 'the shared signal belongs in Play')
equal(favoriteButton?.group, '遊ぶ', 'the favorite is managed from Play')
const beforeSignal = effects.length
signalButton?.callback?.(robot, '3')
equal(effects.length, beforeSignal + 1, 'teaching a signal should prompt for head taps')
favoriteButton?.callback?.(robot, 'check')
equal(effects.length, beforeSignal + 2, 'the favorite can be inspected without tapping')
const reactionButton = buttons.find((button) => button.key === 'companion-reaction')
equal(reactionButton?.options?.length, REACTION_NAMES.length, 'all reactions should be selectable')
for (const name of REACTION_NAMES) {
  reactionButton?.callback?.(robot, name)
  equal(playedReactions[playedReactions.length - 1], name, 'reaction choice should dispatch its name')
}
const reactionCount = playedReactions.length
reactionButton?.callback?.(robot, 'unknown')
equal(playedReactions.length, reactionCount, 'invalid reaction choices must be ignored')
for (const name of PERFORMANCE_NAMES) {
  const button = buttons.find((button) => button.key === `companion-${name}`)
  assert(button, `${name} should have a play button`)
  button?.callback?.(robot)
  equal(playedPerformances[playedPerformances.length - 1], name, 'play button should dispatch its name')
}
buttons.find((button) => button.key === 'toggleFace')?.callback?.(robot, 'dog')
equal(faces.length, 1, 'face choice should replace the rendered face')
equal(events[events.length - 1]?.[1], 'dog', 'face choice should distribute the selected face mode')
buttons.find((button) => button.key === 'cycleEmotion')?.callback?.(robot, String(Emotion.ANGRY))
equal(emotions[emotions.length - 1], Emotion.ANGRY, 'emotion choice should update the face context')
buttons.find((button) => button.key === 'toggleColor')?.callback?.(robot, 'dark')
equal(colors[colors.length - 2]?.[0], 'primary', 'color choice should update the primary face color')
equal(colors[colors.length - 2]?.[1], 0x00, 'dark color choice should make the primary face color black')
equal(colors[colors.length - 1]?.[0], 'secondary', 'color choice should update the secondary face color')
equal(colors[colors.length - 1]?.[1], 0xff, 'dark color choice should make the secondary face color white')
assert(
  buttons.every((button) => button.key !== 'cameraPreview'),
  'cameraPreview button should not be registered when camera is unavailable',
)
const speakButton = buttons.find((button) => button.key === 'speakStackchan')
assert(speakButton, 'speakStackchan button should be registered')
assert(touchPanel.listener, 'touchPanel subscriber should be registered')
touchPanel.listener?.({ gesture: 'forwardSwipe', position: 0.25, intensity: 3, ticks: 100 })
touchPanel.listener?.({ gesture: 'backwardSwipe', position: 0.75, intensity: 3, ticks: 500 })
equal(emotions[emotions.length - 1], Emotion.HAPPY, 'petting swipe pair should set HAPPY emotion')
assert(effects.length > 0, 'petting should add a visible emotion effect')

async function testSpeakStackchan() {
  const drawerCloseCountBeforeSpeech = drawerCloseCount
  await speakButton?.callback?.(robot)
  equal(speechRequests.length, 1, 'speakStackchan should request one utterance')
  equal(speechRequests[0], 'こんにちわ。すたっくちゃんです。', 'speakStackchan should request its greeting')
  equal(drawerCloseCount - drawerCloseCountBeforeSpeech, 1, 'speakStackchan should close the drawer before speaking')
}

async function testServoRecovery() {
  const servoButton = buttons.find((button) => button.key === 'servoTest')
  assert(servoButton, 'servoTest button should be registered')
  try {
    servoFailure = new Error('servo unavailable')
    await servoButton.callback?.(robot)
    assert(balloonMessages.includes('servo error'), 'servo failures should be visible instead of aborting the runtime')
    const requestsAfterFirstFailure = torqueRequests.length

    await servoButton.callback?.(robot)
    assert(torqueRequests.length > requestsAfterFirstFailure, 'servo failure should release the moving guard for retry')
  } finally {
    servoFailure = undefined
  }
}

async function runAsyncTests() {
  await testSpeakStackchan()
  await testServoRecovery()
  trace('ok\n')
}

runAsyncTests().catch((error) => {
  trace(`default behavior async test error: ${String(error)}\n`)
  throw error
})
