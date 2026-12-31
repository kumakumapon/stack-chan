import type { StackchanAppBehavior } from 'app-behavior'
import { installCompanion } from 'app-default-behavior/companion'
import { DogFace, ImageFace, SimpleFace } from 'behaviors/face'
import type { CameraImageType } from 'camera'
import { type CameraPreviewFrame, createCameraPreviewDialog, prepareCameraPreviewFrame } from 'camera-preview'
import { carryState } from 'companion-carry'
import { type FaceDetector, FaceFollow } from 'companion-face'
import { Emoticon, type EmoticonKey } from 'effects/emoticon'
import { SpeechBalloon } from 'effects/speech-balloon'
import { Emotion, EmotionNames } from 'face-state'
import { type HandAnimationName, isHandAnimationName } from 'hands'
import type { MotionType } from 'imu'
import { localize } from 'localization'
import config from 'mc/config'
import Modules from 'modules'
import { monotonicNow } from 'monotonic-clock'
import type { Content as PiuContent } from 'piu/MC'
import { randomBetween, wait } from 'stackchan-util'
import Timer from 'timer'
import { ActionButton } from 'ui-controls'

const FORWARD = {
  y: 0,
  p: 0,
  r: 0,
}
const LEFT = {
  ...FORWARD,
  y: Math.PI / 6,
}
const RIGHT = {
  ...FORWARD,
  y: -Math.PI / 6,
}
const DOWN = {
  ...FORWARD,
  p: Math.PI / 32,
}
const UP = {
  ...FORWARD,
  p: -Math.PI / 6,
}
const RECORD_PLAYBACK_DURATION_MS = 2000
const CAMERA_PREVIEW_DURATION_MS = 5000
const CAMERA_PREVIEW_STOP_DELAY_MS = 120
// Capture at the GC0308's native QQVGA size. The preview renderer scales this
// to 200x120; requesting 200 pixels wide selects the larger 240x176 mode and
// increases both the contiguous DMA requirement and frame overflow pressure.
const CAMERA_PREVIEW_CAPTURE_WIDTH = 160
const CAMERA_PREVIEW_CAPTURE_HEIGHT = 120
const CAMERA_PREVIEW_CAPTURE_IMAGE_TYPE: CameraImageType =
  (config as { format?: string }).format === 'RGB565BE' ? 'rgb565be' : 'rgb565le'
const TOUCH_PANEL_PETTING_WINDOW_MS = 1500
const TOUCH_PANEL_HAPPY_DURATION_MS = 5000
const TOUCH_PANEL_PET_MOTION_STEP_MS = 220
const TOUCH_PANEL_PET_MOTION_STEP_SEC = TOUCH_PANEL_PET_MOTION_STEP_MS / 1000
const MOTION_DETECT_COLD_DURATION_MS = 5000
const SPEECH_SYNTHESIS_TEXT = 'こんにちわ。すたっくちゃんです。'

function errorMessage(error: unknown): string {
  if (error && typeof error === 'object' && 'message' in error) {
    return String((error as { message: unknown }).message)
  }
  return String(error)
}

export const onContextCreated: NonNullable<StackchanAppBehavior['onContextCreated']> = (robot, options) => {
  const available = installCompanion(robot, options)
  let previewBusy = false
  const carry = carryState(robot)
  const addDiagnostic: typeof robot.drawer.addDrawerButton = (button) =>
    robot.drawer.addDrawerButton({
      ...button,
      callback: (target, value) => {
        carry.stopTracking?.()
        return button.callback(target, value)
      },
      group: button.key === 'toggleFace' || button.key === 'toggleColor' ? '設定' : '診断',
    })
  const emotions: Emotion[] = EmotionNames.map((name) => Emotion[name])
  const emotionOptions = EmotionNames.map((name) => ({
    value: String(Emotion[name]),
    label: localize(`drawer.emotion.${name.toLowerCase()}`),
  }))
  let speechVisible = false
  let emoticonEffect: PiuContent | null = null
  let currentEmotion: Emotion = Emotion.NEUTRAL
  let pettingRestoreTimer: ReturnType<typeof Timer.set> | undefined
  let pettingPreviousEmotion: Emotion | undefined
  let pettingPreviousRotation: typeof robot.pose.body.rotation | undefined
  let pettingMotionActive = false
  let pettingGeneration = 0
  let pettingHoldTimer: ReturnType<typeof Timer.set> | undefined
  let motionDetectRestoreTimer: ReturnType<typeof Timer.set> | undefined
  let motionDetectPreviousEmotion: Emotion | undefined
  let pettingCount = 0
  let isFollowing = false
  let closed = false
  const interactionController = (
    robot.ui.application as
      | {
          behavior?: {
            onCompanionPetting?: () => boolean | 'favorite'
            onCompanionMotion?: () => boolean
            onCompanionSignal?: () => boolean
          }
        }
      | undefined
  )?.behavior
  const emotionKeyMap: Record<Emotion, EmoticonKey | null> = {
    [Emotion.HAPPY]: 'heart',
    [Emotion.ANGRY]: 'angry',
    [Emotion.SAD]: 'tear',
    [Emotion.HOT]: 'sweat',
    [Emotion.SLEEPY]: 'sleepy',
    [Emotion.NEUTRAL]: null,
    [Emotion.DOUBTFUL]: null,
    [Emotion.COLD]: null,
    [Emotion.SURPRISED]: null,
    [Emotion.CURIOUS]: null,
    [Emotion.SHY]: 'heart',
    [Emotion.EXCITED]: 'heart',
    [Emotion.RELAXED]: null,
    [Emotion.WORRIED]: 'sweat',
    [Emotion.CONFIDENT]: null,
    [Emotion.WINK]: 'heart',
    [Emotion.LOVE]: 'heart',
    [Emotion.STARSTRUCK]: null,
    [Emotion.DIZZY]: null,
    [Emotion.LAUGHING]: null,
    [Emotion.CRYING]: 'tear',
    [Emotion.MISCHIEVOUS]: null,
    [Emotion.FOCUSED]: null,
    [Emotion.GLITCH]: null,
    [Emotion.ROBOT]: null,
    [Emotion.DREAMING]: 'sleepy',
    [Emotion.SPARKLING]: null,
    [Emotion.ELECTRIC]: null,
  }
  const setEmotionWithEffect = (target: typeof robot, nextEmotion: Emotion) => {
    currentEmotion = nextEmotion
    target.setEmotion(nextEmotion)
    if (emoticonEffect) {
      target.ui.removeEffect(emoticonEffect)
      emoticonEffect = null
    }
    const key = emotionKeyMap[nextEmotion]
    if (key) {
      emoticonEffect = new Emoticon({ key, name: 'emotion' })
      target.ui.addEffect(emoticonEffect)
    }
  }
  const cancelPetting = () => {
    pettingGeneration++
    if (pettingRestoreTimer || pettingHoldTimer || pettingMotionActive) {
      if (pettingRestoreTimer) Timer.clear(pettingRestoreTimer)
      if (pettingHoldTimer) Timer.clear(pettingHoldTimer)
      pettingRestoreTimer = pettingHoldTimer = undefined
      pettingPreviousRotation = undefined
      pettingPreviousEmotion = undefined
      void robot
        .setTorque(false)
        .catch((error) => trace(`[TouchPanel] canceled petting torque release error ${errorMessage(error)}\n`))
    }
  }
  carry.onLift = () => {
    robot.lookAway()
    if (isFollowing) {
      void robot.setTorque(false).catch((error) => trace(`[Look] release error ${errorMessage(error)}\n`))
    }
    const previous = pettingPreviousEmotion ?? motionDetectPreviousEmotion
    cancelPetting()
    if (motionDetectRestoreTimer) Timer.clear(motionDetectRestoreTimer)
    motionDetectRestoreTimer = undefined
    motionDetectPreviousEmotion = undefined
    if (previous !== undefined && !robot.reaction.status().active && !robot.performance.status().active)
      setEmotionWithEffect(robot, previous)
  }
  const poseForRotation = (rotation: typeof robot.pose.body.rotation) => ({
    position: { ...robot.pose.body.position },
    rotation,
  })
  const runPettingHoldMotion = async (upRotation: typeof robot.pose.body.rotation) => {
    try {
      await robot.setPose(poseForRotation(upRotation), TOUCH_PANEL_PET_MOTION_STEP_SEC)
    } catch (error) {
      trace(`[TouchPanel] pet hold motion error ${errorMessage(error)}\n`)
      try {
        await robot.setTorque(false)
      } catch (torqueError) {
        trace(`[TouchPanel] pet hold torque release error ${errorMessage(torqueError)}\n`)
      }
    }
  }
  const runPettingMotion = async (
    upRotation: typeof robot.pose.body.rotation,
    leftRight: (direction: number) => typeof robot.pose.body.rotation,
    firstDirection: number,
  ) => {
    const generation = pettingGeneration
    const interrupted = () => generation !== pettingGeneration || carry.held
    try {
      await robot.setTorque(true)
      if (interrupted()) return
      // Multiple visible steps make this read as head shaking, not a single pose change.
      await robot.setPose(poseForRotation(leftRight(firstDirection)), TOUCH_PANEL_PET_MOTION_STEP_SEC)
      await wait(TOUCH_PANEL_PET_MOTION_STEP_MS)
      if (interrupted()) return
      await robot.setPose(poseForRotation(leftRight(-firstDirection)), TOUCH_PANEL_PET_MOTION_STEP_SEC)
      await wait(TOUCH_PANEL_PET_MOTION_STEP_MS)
      if (interrupted()) return
      await robot.setPose(poseForRotation(leftRight(firstDirection * 0.55)), TOUCH_PANEL_PET_MOTION_STEP_SEC)
      await wait(TOUCH_PANEL_PET_MOTION_STEP_MS)
      if (interrupted()) return
      // Keep the happy reaction looking upward until the restore timer returns to the original pose.
      await robot.setPose(poseForRotation(upRotation), TOUCH_PANEL_PET_MOTION_STEP_SEC)
      if (interrupted()) return
      pettingHoldTimer = Timer.set(() => {
        pettingHoldTimer = undefined
        void runPettingHoldMotion(upRotation)
      }, TOUCH_PANEL_PET_MOTION_STEP_MS * 2)
    } catch (error) {
      trace(`[TouchPanel] pet motion error ${errorMessage(error)}\n`)
      try {
        await robot.setTorque(false)
      } catch (torqueError) {
        trace(`[TouchPanel] pet motion torque release error ${errorMessage(torqueError)}\n`)
      }
    } finally {
      pettingMotionActive = false
    }
  }
  const runPettingRestoreMotion = async (rotation: typeof robot.pose.body.rotation) => {
    try {
      await robot.setPose(poseForRotation(rotation), TOUCH_PANEL_PET_MOTION_STEP_SEC)
    } catch (error) {
      trace(`[TouchPanel] restore motion error ${errorMessage(error)}\n`)
    } finally {
      try {
        await robot.setTorque(false)
      } catch (torqueError) {
        trace(`[TouchPanel] restore torque release error ${errorMessage(torqueError)}\n`)
      }
    }
  }

  let faceMode: 'simple' | 'dog' | 'image' = 'simple'
  let handAnimation: HandAnimationName = 'none'
  let cameraPreviewTimer: ReturnType<typeof Timer.set> | undefined
  const syncFaceMode = (
    app = robot.ui.application as { distribute?: (event: string, payload: unknown) => void } | undefined,
  ) => {
    app?.distribute?.('onFaceMode', faceMode)
  }
  const syncHandAnimation = () => robot.ui.setHandAnimation(handAnimation)
  const closeDrawer = () => robot.ui.closeDrawer()
  const createCurrentFace = () =>
    faceMode === 'dog' ? new DogFace({}) : faceMode === 'image' ? new ImageFace({}) : new SimpleFace({})
  const restoreCameraPreview = () => {
    if (cameraPreviewTimer) {
      Timer.clear(cameraPreviewTimer)
      cameraPreviewTimer = undefined
    }
    // Restore the preserved face main component (keeps the current avatar mode/emotion).
    robot.ui.showFace()
    robot.hideBalloon()
  }
  addDiagnostic({
    key: 'toggleFace',
    label: localize('drawer.face'),
    kind: 'choice',
    value: faceMode,
    options: [
      { value: 'simple', label: localize('drawer.face.simple') },
      { value: 'dog', label: localize('drawer.face.dog') },
      { value: 'image', label: localize('drawer.face.image') },
    ],
    callback: (target, value) => {
      if (value !== 'simple' && value !== 'dog' && value !== 'image') return
      faceMode = value
      target.ui.setFace(createCurrentFace())
      const app = target.ui.application as { distribute?: (event: string, payload: unknown) => void } | undefined
      syncFaceMode(app)
    },
  })
  syncFaceMode()
  addDiagnostic({
    key: 'cycleEmotion',
    label: localize('drawer.emotion'),
    kind: 'choice',
    value: String(currentEmotion),
    options: emotionOptions,
    callback: (target, value) => {
      const nextEmotion = Number(value) as Emotion
      if (!emotions.includes(nextEmotion) && nextEmotion !== Emotion.NEUTRAL) return
      cancelPetting()
      setEmotionWithEffect(target, nextEmotion)
    },
  })
  addDiagnostic({
    key: 'toggleSpeech',
    label: localize('drawer.balloon'),
    kind: 'toggle',
    initialState: speechVisible,
    callback: (target) => {
      speechVisible = !speechVisible
      if (speechVisible) {
        target.showBalloon('Hello from Stack-chan')
      } else {
        target.hideBalloon()
      }
      robot.drawer.setDrawerButtonState('toggleSpeech', speechVisible)
    },
  })
  addDiagnostic({
    key: 'speakStackchan',
    label: 'Speak',
    callback: async (target) => {
      closeDrawer()
      try {
        const result = await target.audio.say(SPEECH_SYNTHESIS_TEXT)
        if ('reason' in result) trace(`[SpeechSynthesis] ${result.reason}\n`)
      } catch (error) {
        trace(`[SpeechSynthesis] error ${errorMessage(error)}\n`)
      }
    },
  })
  addDiagnostic({
    key: 'handAnimation',
    label: '手',
    kind: 'choice',
    value: handAnimation,
    options: [
      { value: 'none', label: '無し' },
      { value: 'rock-paper-scissors', label: 'グーチョキパー' },
      { value: 'clap', label: '拍手' },
      { value: 'thinking', label: '考え中' },
    ],
    callback: (target, value) => {
      if (!isHandAnimationName(value)) return
      handAnimation = value
      target.ui.setHandAnimation(handAnimation)
      target.ui.closeDrawer()
    },
  })
  syncHandAnimation()

  const runCameraPreview = async (target: typeof robot) => {
    if (previewBusy || carry.stopTracking) return
    previewBusy = true
    let frame: Awaited<ReturnType<typeof target.camera.capture>> | undefined
    let previewFrame: CameraPreviewFrame | undefined
    const stopCameraAfterPreviewPaint = () =>
      new Promise<void>((resolve) => {
        Timer.set(() => {
          try {
            trace('[CameraPreview] camera stop begin\n')
            const result = target.camera.stop()
            if (result && typeof (result as { then?: unknown }).then === 'function') {
              ;(result as Promise<void>).then(
                () => {
                  trace('[CameraPreview] camera stop done\n')
                  resolve()
                },
                (stopError: unknown) => {
                  trace(`[CameraPreview] stop error ${errorMessage(stopError)}\n`)
                  resolve()
                },
              )
            } else {
              trace('[CameraPreview] camera stop done\n')
              resolve()
            }
          } catch (stopError) {
            trace(`[CameraPreview] stop error ${errorMessage(stopError)}\n`)
            resolve()
          }
        }, CAMERA_PREVIEW_STOP_DELAY_MS)
      })
    try {
      target.showBalloon('starting camera...')
      await target.camera.start({
        width: CAMERA_PREVIEW_CAPTURE_WIDTH,
        height: CAMERA_PREVIEW_CAPTURE_HEIGHT,
        imageType: CAMERA_PREVIEW_CAPTURE_IMAGE_TYPE,
      })
      frame = await target.camera.capture({
        width: CAMERA_PREVIEW_CAPTURE_WIDTH,
        height: CAMERA_PREVIEW_CAPTURE_HEIGHT,
        imageType: CAMERA_PREVIEW_CAPTURE_IMAGE_TYPE,
      })
      if (!frame) {
        trace('[CameraPreview] capture returned no frame\n')
        target.showBalloon('camera unavailable')
        return
      }
      previewFrame = prepareCameraPreviewFrame(frame)
      // Swap the whole main area for a full-area preview dialog; AppBar/Drawer stay active on top.
      // The dialog draws its own caption, so no preview-time balloon is needed.
      target.ui.setMain(
        createCameraPreviewDialog(previewFrame, {
          onRender: (mode) => {
            trace(`[CameraPreview] render mode=${mode}\n`)
          },
          onDismiss: restoreCameraPreview,
        }),
      )
      trace(
        `[CameraPreview] rendered ${previewFrame.width}x${previewFrame.height} ${previewFrame.imageType} via Piu Port\n`,
      )
      closeDrawer()
      if (cameraPreviewTimer) Timer.clear(cameraPreviewTimer)
      cameraPreviewTimer = Timer.set(restoreCameraPreview, CAMERA_PREVIEW_DURATION_MS)
    } catch (error) {
      trace(`[CameraPreview] error ${errorMessage(error)}\n`)
      try {
        target.showBalloon('camera error')
      } catch (balloonError) {
        trace(`[CameraPreview] error balloon failed ${errorMessage(balloonError)}\n`)
      }
    } finally {
      if (frame) {
        trace('[CameraPreview] frame close begin\n')
        frame.close?.()
        trace('[CameraPreview] frame close done\n')
      }
      await stopCameraAfterPreviewPaint()
      previewBusy = false
      hideBalloonLater(1200)
    }
  }
  if (robot.camera.available && Modules.has('face-locator') && !Modules.has('mod')) {
    const notice = (key: string) => {
      const balloon = new SpeechBalloon({ text: localize(key) })
      robot.ui.addEffect(balloon)
      Timer.set(() => {
        if (!closed) robot.ui.removeEffect(balloon)
      }, 2000)
    }
    robot.drawer.addDrawerButton({
      key: 'companion-follow',
      group: '遊ぶ',
      label: localize('follow.title'),
      icon: 'camera',
      callback: () => {
        closeDrawer()
        if (carry.stopTracking) return carry.stopTracking()
        const ready = (greeting: boolean) =>
          !closed && !isMoving && !isFollowing && !previewBusy && !pettingMotionActive && available(greeting)
        if (!ready(false)) {
          notice('follow.busy')
          return
        }
        const stop = new ActionButton(
          {
            name: 'followStop',
            icon: 'camera',
            label: localize('follow.stop'),
            onTap: () => session.stop(),
          },
          { left: 60, right: 60, bottom: 6, height: 40 },
        )
        const session = new FaceFollow({
          camera: robot.camera,
          detector: Modules.importNow('face-locator') as FaceDetector,
          format: CAMERA_PREVIEW_CAPTURE_IMAGE_TYPE,
          ready,
          read: async () => {
            const result = await robot.motion.getRotation()
            return result.success ? result.value : undefined
          },
          torque: (on) => robot.setTorque(on),
          move: (yaw, pitch) => robot.setPose(poseForRotation({ y: yaw, p: pitch, r: 0 }), 0.1),
          greet: () => {
            const result = robot.reaction.playOwned?.('happy-sparkle', { intensity: 0.4 })
            return result?.ok ? result : undefined
          },
          finish: (failed) => {
            Timer.clear(timer)
            carry.stopTracking = undefined
            if (closed) return
            robot.ui.removeEffect(stop)
            if (failed) notice('follow.error')
          },
        })
        robot.ui.addEffect(stop)
        carry.stopTracking = () => session.stop()
        const timer = Timer.repeat(() => void session.tick(monotonicNow()), 100)
        void session.start()
      },
    })
  }
  if (robot.camera.available !== false) {
    addDiagnostic({
      key: 'cameraPreview',
      label: localize('drawer.camera'),
      icon: 'camera',
      callback: (target) => runCameraPreview(target),
    })
  }

  /**
   * Look around (Drawer toggle)
   */
  const toggleLookAround = async () => {
    if (carry.held) return
    const nextFollowing = !isFollowing
    try {
      await robot.setTorque(nextFollowing)
      if (closed || carry.held) {
        if (nextFollowing) await robot.setTorque(false)
        return
      }
      isFollowing = nextFollowing
      robot.drawer.setDrawerButtonState('toggleLookAround', isFollowing)
      const text = isFollowing ? 'looking' : 'look away'
      robot.showBalloon(text)
      await wait(1000)
      robot.hideBalloon()
    } catch (error) {
      trace(`[Look] toggle error ${errorMessage(error)}\n`)
      robot.drawer.setDrawerButtonState('toggleLookAround', isFollowing)
    }
  }
  const targetLoop = () => {
    if (carry.held || !isFollowing) {
      robot.lookAway()
      return
    }
    const x = randomBetween(0.4, 1.0)
    const y = randomBetween(-0.4, 0.4)
    const z = randomBetween(-0.02, 0.2)
    trace(`looking at: [${x}, ${y}, ${z}]\n`)
    robot.lookAt([x, y, z])
  }
  const lookTimer = Timer.repeat(targetLoop, 5000)
  addDiagnostic({
    key: 'toggleLookAround',
    label: localize('drawer.lookAround'),
    kind: 'toggle',
    initialState: isFollowing,
    callback: toggleLookAround,
  })

  /**
   * Servo test (Drawer action)
   */
  let isMoving = false
  const runServoTest = async () => {
    if (isMoving || carry.held) return
    isMoving = true
    let failed = false
    const rotations = [LEFT, RIGHT, DOWN, UP, FORWARD]
    try {
      isFollowing = false
      robot.lookAway()
      robot.drawer.setDrawerButtonState('toggleLookAround', false)
      robot.showBalloon('moving...')
      await robot.setTorque(true)
      for (const rotation of rotations) {
        if (closed || carry.held) break
        await robot.setPose(poseForRotation(rotation))
        await wait(1000)
      }
    } catch (error) {
      failed = true
      trace(`[ServoTest] motion error ${errorMessage(error)}\n`)
      robot.showBalloon('servo error')
    } finally {
      try {
        await robot.setTorque(false)
      } catch (error) {
        failed = true
        trace(`[ServoTest] torque release error ${errorMessage(error)}\n`)
        robot.showBalloon('servo error')
      }
      isMoving = false
      if (failed) {
        Timer.set(() => robot.hideBalloon(), 1200)
      } else {
        robot.hideBalloon()
      }
    }
  }
  const startServoTest = () =>
    runServoTest().catch((error) => {
      isMoving = false
      trace(`[ServoTest] unexpected error ${errorMessage(error)}\n`)
    })
  addDiagnostic({
    key: 'servoTest',
    label: localize('drawer.servo'),
    icon: 'play',
    callback: startServoTest,
  })

  /**
   * LED test(Drawer action)
   */
  if (Object.keys(robot.led).length) {
    const ledName = Object.keys(robot.led)[0] as string
    let isLighting = false
    const toggleLED = () => {
      isLighting = !isLighting
      if (isLighting) {
        robot.lightRainbow(ledName)
      } else {
        robot.lightOff(ledName)
      }
      robot.drawer.setDrawerButtonState('toggleLED', isLighting)
    }
    addDiagnostic({
      key: 'toggleLED',
      label: 'LED',
      kind: 'toggle',
      initialState: isLighting,
      callback: toggleLED,
    })
  }

  /**
   * Audio tests (Drawer actions)
   */
  let isAudioTesting = false
  const hideBalloonLater = (delay = 900) => {
    Timer.set(() => {
      robot.hideBalloon()
    }, delay)
  }
  const runPlayTone = async () => {
    if (isAudioTesting) return
    isAudioTesting = true
    robot.showBalloon('playing tone...')
    try {
      trace('[AudioTest] playTone start\n')
      await robot.tone(880, 400, 0.35)
      trace('[AudioTest] playTone complete\n')
      robot.showBalloon('tone complete')
    } catch (error) {
      trace(`[AudioTest] playTone error ${errorMessage(error)}\n`)
      robot.showBalloon('tone error')
    } finally {
      isAudioTesting = false
      hideBalloonLater()
    }
  }
  const runRecordPlayback = async () => {
    if (isAudioTesting) return
    isAudioTesting = true
    robot.showBalloon('recording...')
    try {
      trace(`[AudioTest] record start duration=${RECORD_PLAYBACK_DURATION_MS}\n`)
      const buffer = await robot.record(RECORD_PLAYBACK_DURATION_MS)
      trace(`[AudioTest] record complete bytes=${buffer.byteLength}\n`)
      if (buffer.byteLength === 0) {
        robot.showBalloon('record failed')
        return
      }

      trace('[AudioTest] playback start\n')
      robot.showBalloon('playing...')
      const played = await robot.playAudio(buffer)
      trace(`[AudioTest] playback complete played=${played}\n`)
      robot.showBalloon(played ? 'playback complete' : `recorded ${buffer.byteLength} bytes`)
    } catch (error) {
      trace(`[AudioTest] record playback error ${errorMessage(error)}\n`)
      robot.showBalloon('audio error')
    } finally {
      isAudioTesting = false
      hideBalloonLater(1200)
    }
  }
  addDiagnostic({
    key: 'playTone',
    label: localize('drawer.playSound'),
    icon: 'play',
    callback: runPlayTone,
  })
  addDiagnostic({
    key: 'recordPlayback',
    label: localize('drawer.recordAndPlay'),
    icon: 'microphone',
    callback: runRecordPlayback,
  })

  /**
   * Change color (Drawer action)
   */
  let colorMode: 'dark' | 'light' = 'light'
  const colorOptions = [
    { value: 'light', label: localize('drawer.color.light'), color: '#ffffff' },
    { value: 'dark', label: localize('drawer.color.dark'), color: '#000000' },
  ]
  function selectColor(_target: typeof robot, value?: string) {
    if (value === 'dark' || value === 'light') applyColor(value)
  }
  const registerColorDrawerButton = () => {
    addDiagnostic({
      key: 'toggleColor',
      label: localize('drawer.colorScheme'),
      kind: 'swatch',
      value: colorMode,
      options: colorOptions,
      callback: selectColor,
    })
  }
  const applyColor = (value: 'dark' | 'light') => {
    colorMode = value
    if (colorMode === 'light') {
      robot.setColor('primary', 0xff, 0xff, 0xff)
      robot.setColor('secondary', 0x00, 0x00, 0x00)
    } else {
      robot.setColor('primary', 0x00, 0x00, 0x00)
      robot.setColor('secondary', 0xff, 0xff, 0xff)
    }
    registerColorDrawerButton()
  }
  registerColorDrawerButton()

  if (robot.imu != null) {
    const motionEmotionMap: Record<MotionType, Emotion> = {
      upsideDown: Emotion.SURPRISED,
      fallenForward: Emotion.WORRIED,
      fallenBackward: Emotion.WORRIED,
      fallenLeft: Emotion.CURIOUS,
      fallenRight: Emotion.CURIOUS,
      shake: Emotion.DIZZY,
    }
    robot.imu.start()
    robot.imu.onEvent = (event) => {
      if (interactionController?.onCompanionMotion?.() === false) return
      const type = event.motion
      trace(`[IMU] motion detected: ${type}\n`)
      if (motionDetectPreviousEmotion === undefined) motionDetectPreviousEmotion = currentEmotion
      if (motionDetectRestoreTimer) Timer.clear(motionDetectRestoreTimer)

      const motionEmotion = motionEmotionMap[type]
      setEmotionWithEffect(robot, motionEmotion)
      motionDetectRestoreTimer = Timer.set(() => {
        if (currentEmotion === motionEmotion) {
          const restoreEmotion = motionDetectPreviousEmotion ?? Emotion.NEUTRAL
          trace(`[IMU] restore emotion ${restoreEmotion}\n`)
          setEmotionWithEffect(robot, restoreEmotion)
        }
        motionDetectPreviousEmotion = undefined
        motionDetectRestoreTimer = undefined
      }, MOTION_DETECT_COLD_DURATION_MS)
    }
  }

  if (robot.button != null) {
    if (robot.button.a != null) {
      robot.button.a.onEvent = (event) => {
        if (!event.pressed) {
          return
        }
        void toggleLookAround().catch((error) => trace(`[Button] look error ${errorMessage(error)}\n`))
      }
    }
    if (robot.button.b != null) {
      robot.button.b.onEvent = (event) => {
        if (!event.pressed) {
          return
        }
        void startServoTest()
      }
    }
    if (robot.button.c != null) {
      robot.button.c.onEvent = (event) => {
        if (!event.pressed) {
          return
        }
        applyColor(colorMode === 'light' ? 'dark' : 'light')
      }
    }
  }

  let removePetting: (() => void) | undefined
  if (robot.touchPanel != null) {
    let lastForwardSwipeTicks: number | undefined
    let lastBackwardSwipeTicks: number | undefined
    removePetting = robot.touchPanel.subscribe((event) => {
      const type = event.gesture
      trace(`[TouchPanel] gesture: ${type}\n`)
      if (carry.held || interactionController?.onCompanionSignal?.()) {
        lastForwardSwipeTicks = lastBackwardSwipeTicks = undefined
        return
      }
      if (type !== 'forwardSwipe' && type !== 'backwardSwipe') return

      if (type === 'forwardSwipe') lastForwardSwipeTicks = event.ticks
      else lastBackwardSwipeTicks = event.ticks

      const hasRecentForwardSwipe =
        lastForwardSwipeTicks !== undefined && event.ticks - lastForwardSwipeTicks <= TOUCH_PANEL_PETTING_WINDOW_MS
      const hasRecentBackwardSwipe =
        lastBackwardSwipeTicks !== undefined && event.ticks - lastBackwardSwipeTicks <= TOUCH_PANEL_PETTING_WINDOW_MS
      if (hasRecentForwardSwipe && hasRecentBackwardSwipe) {
        const response = interactionController?.onCompanionPetting?.()
        if (response === false) {
          lastForwardSwipeTicks = lastBackwardSwipeTicks = undefined
          return
        }
        const pettingEmotion =
          response === 'favorite' ? Emotion.WINK : [Emotion.HAPPY, Emotion.LOVE, Emotion.SPARKLING][pettingCount++ % 3]
        trace(`[TouchPanel] petting detected: set emotion ${pettingEmotion} with heart effect\n`)
        if (pettingPreviousEmotion === undefined) pettingPreviousEmotion = currentEmotion
        if (pettingPreviousRotation === undefined) pettingPreviousRotation = { ...robot.pose.body.rotation }
        if (pettingRestoreTimer) Timer.clear(pettingRestoreTimer)
        if (pettingHoldTimer) {
          Timer.clear(pettingHoldTimer)
          pettingHoldTimer = undefined
        }
        setEmotionWithEffect(robot, pettingEmotion)
        if (!pettingMotionActive) {
          pettingMotionActive = true
          const baseRotation = pettingPreviousRotation
          const yawAmount = randomBetween(Math.PI / 15, Math.PI / 10)
          const pitch = Math.max(-Math.PI / 4, baseRotation.p - randomBetween(Math.PI / 10, Math.PI / 8))
          const firstDirection = Math.random() < 0.5 ? -1 : 1
          const upRotation = { ...baseRotation, p: pitch }
          const leftRight = (direction: number) => ({
            ...baseRotation,
            p: pitch,
            y: Math.max(-Math.PI / 6, Math.min(Math.PI / 6, baseRotation.y + direction * yawAmount)),
          })
          trace(
            `[TouchPanel] pet motion shake yaw=${yawAmount.toFixed(3)} pitch=${pitch.toFixed(3)} direction=${firstDirection}\n`,
          )
          void runPettingMotion(upRotation, leftRight, firstDirection).catch((error) =>
            trace(`[TouchPanel] pet motion rejected ${errorMessage(error)}\n`),
          )
        }
        pettingRestoreTimer = Timer.set(() => {
          const restoreEmotion = pettingPreviousEmotion ?? Emotion.NEUTRAL
          trace(`[TouchPanel] restore emotion ${restoreEmotion}\n`)
          setEmotionWithEffect(robot, restoreEmotion)
          if (pettingHoldTimer) {
            Timer.clear(pettingHoldTimer)
            pettingHoldTimer = undefined
          }
          if (pettingPreviousRotation) {
            void runPettingRestoreMotion(pettingPreviousRotation).catch((error) =>
              trace(`[TouchPanel] restore motion rejected ${errorMessage(error)}\n`),
            )
          }
          pettingPreviousEmotion = undefined
          pettingPreviousRotation = undefined
          pettingRestoreTimer = undefined
        }, TOUCH_PANEL_HAPPY_DURATION_MS)
        lastForwardSwipeTicks = undefined
        lastBackwardSwipeTicks = undefined
      }
    })
  }
  robot.lifecycle.onClose?.(() => {
    closed = true
    Timer.clear(lookTimer)
    cancelPetting()
    if (motionDetectRestoreTimer) Timer.clear(motionDetectRestoreTimer)
    removePetting?.()
  })
}
