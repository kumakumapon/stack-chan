import type {
  DrawerButtonSpec,
  DrawerButtonViewSpec,
  DrawerCapability,
  RobotUI,
  ShowBalloonOptions,
  StackchanContext,
  UIEffect,
} from 'capabilities'
import { SpeechBalloon } from 'effects/speech-balloon'
import {
  createFaceState,
  Emotion,
  type FaceEyeKey,
  type FaceState,
  type FaceThemeKey,
  setColorRGB,
} from 'face-state'
import {
  type Pose,
  type Rotation,
  type Vector3,
  writeBodyRelativeVector3,
  writePositionRelativeVector3,
  writeRotationFromVector3,
} from 'stackchan-util'

const LEFT_RIGHT = Object.freeze(['left', 'right'] as const)

type RuntimeUIPose = {
  body: Pose
  eyes: {
    left: Pose
    right: Pose
  }
}

type RuntimeUIOptions = {
  sleeping?(): boolean
  getContext: () => StackchanContext
  getPose: () => RuntimeUIPose
  getGazePoint: () => Vector3 | null | undefined
  isPaused: () => boolean
}

const BALLOON_OPTION_KEYS = ['left', 'right', 'top', 'bottom', 'width', 'height', 'tail'] as const

type SpeechBalloonBehavior = {
  setText?: (content: UIEffect, text: string) => void
}

function sameBalloonOptions(current: ShowBalloonOptions | null, next: ShowBalloonOptions): boolean {
  if (!current) return false
  return BALLOON_OPTION_KEYS.every((key) => current[key] === next[key])
}

export class StackchanRuntimeUI {
  #balloon: UIEffect | null = null
  #balloonOptions: ShowBalloonOptions | null = null
  #drawerButtonSpecs = new Map<string, DrawerButtonSpec>()
  #drawerButtonStates = new Map<string, boolean>()
  #drawerRegistry: DrawerCapability
  #drawerGroup: string | undefined
  #groupKeys = new Set<string>()
  #emotion: Emotion
  #eyeOpen = { left: 1, right: 1 }
  #eyeGazePoint: Vector3 = [0, 0, 0]
  #eyeGazeRotation: Rotation = { y: 0, p: 0, r: 0 }
  #faceState: FaceState
  #mouthOpen = 0
  #options: RuntimeUIOptions
  #relativeGazePoint: Vector3 = [0, 0, 0]
  #ui: RobotUI

  constructor(ui: RobotUI, options: RuntimeUIOptions) {
    this.#ui = ui
    this.#options = options
    this.#faceState = createFaceState()
    this.#emotion = this.#faceState.emotion
    this.#drawerRegistry = {
      addDrawerButton: (button) => this.addDrawerButton(button),
      removeDrawerButton: (key) => this.removeDrawerButton(key),
      clearDrawerButtons: () => this.clearDrawerButtons(),
      setDrawerButtonState: (key, active) => this.setDrawerButtonState(key, active),
    }
  }

  get drawer(): DrawerCapability {
    return this.#drawerRegistry
  }

  get ui(): RobotUI {
    return this.#ui
  }

  useUI(ui: RobotUI) {
    if (ui === this.#ui) return
    this.detachDrawerBindings()
    this.#ui = ui
    this.rebuildDrawerBindings()
  }

  showBalloon(text: string, option: ShowBalloonOptions = {}) {
    if (this.#balloon != null && sameBalloonOptions(this.#balloonOptions, option)) {
      const behavior = this.#balloon.behavior as SpeechBalloonBehavior | undefined
      if (behavior?.setText) {
        behavior.setText(this.#balloon, text)
        return
      }
    }
    this.hideBalloon()
    this.#balloon = new SpeechBalloon({ ...option, text })
    this.#balloonOptions = { ...option }
    this.#ui.addEffect(this.#balloon)
  }

  hideBalloon() {
    if (this.#balloon != null) {
      this.#ui.removeEffect(this.#balloon)
      this.#balloon = null
      this.#balloonOptions = null
    }
  }

  setColor(key: FaceThemeKey, r: number, g: number, b: number): void {
    setColorRGB(this.#faceState.theme[key], r, g, b)
  }

  setEmotion(emotion: Emotion) {
    this.#emotion = emotion
  }

  get emotion(): Emotion {
    return this.#emotion
  }

  setEyeOpen(key: FaceEyeKey, value: number) {
    if (value < 0 || value > 1) {
      throw new Error('value must be between 0 and 1')
    }
    this.#eyeOpen[key] = value
  }

  setMouthOpen(value: number) {
    if (value < 0 || value > 1) {
      throw new Error('value must be between 0 and 1')
    }
    this.#mouthOpen = value
  }

  updateFace(interval: number) {
    if (this.#options.isPaused()) {
      return
    }

    const pose = this.#options.getPose()
    const gazePoint = this.#options.getGazePoint()
    this.#faceState.mouth.open = this.#mouthOpen
    // Render sleep without overwriting the user's selected face or the reaction snapshot.
    const sleeping = this.#options.sleeping?.()
    this.#faceState.eyes.left.open = sleeping ? 0 : this.#eyeOpen.left
    this.#faceState.eyes.right.open = sleeping ? 0 : this.#eyeOpen.right
    this.#faceState.emotion = sleeping ? Emotion.SLEEPY : this.#emotion

    if (gazePoint != null) {
      writeBodyRelativeVector3(this.#relativeGazePoint, gazePoint, pose.body.rotation)
      for (const key of LEFT_RIGHT) {
        const pos = pose.eyes[key].position
        writePositionRelativeVector3(this.#eyeGazePoint, this.#relativeGazePoint, pos)
        writeRotationFromVector3(this.#eyeGazeRotation, this.#eyeGazePoint)
        const eye = this.#faceState.eyes[key]
        eye.gazeX = Math.cos(this.#eyeGazeRotation.y)
        eye.gazeY = Math.cos(this.#eyeGazeRotation.p)
      }
    }

    this.#ui.update(interval, this.#faceState)
  }

  private addDrawerButton({
    key,
    label,
    callback,
    kind,
    initialState,
    value,
    options,
    icon,
    group,
  }: DrawerButtonSpec): void {
    const spec = { key, label, callback, kind, initialState, value, options, icon, group }
    this.#drawerButtonSpecs.set(key, spec)
    this.bindDrawerButton(spec)
    this.#ui.addDrawerButton({ key, label, kind, value, options, icon })
    if (group || this.#groupKeys.size) this.rebuildDrawerBindings()
    if (initialState !== undefined) {
      this.setDrawerButtonState(key, initialState)
    }
  }

  private bindDrawerButton({ key, callback }: DrawerButtonSpec): void {
    const runCallback = (value?: string) => {
      try {
        const result = callback(this.#options.getContext(), value)
        if (result && typeof (result as { catch?: (handler: (err: unknown) => void) => void }).catch === 'function') {
          ;(result as { catch: (handler: (err: unknown) => void) => void }).catch((err: unknown) => {
            trace(`[DrawerButton] callback rejected key=${key} err=${String(err)}\n`)
          })
        }
      } catch (err) {
        trace(`[DrawerButton] callback error key=${key} err=${String(err)}\n`)
      }
    }
    if (!this.#ui.bindDrawerAction(key, runCallback)) {
      trace(`[DrawerButton] skip binding key=${key}\n`)
    }
  }

  private removeDrawerButton(key: string): void {
    this.#drawerButtonSpecs.delete(key)
    this.#drawerButtonStates.delete(key)
    this.#ui.unbindDrawerAction(key)
    this.#ui.removeDrawerButton(key)
    if (this.#groupKeys.size) this.rebuildDrawerBindings()
  }

  private clearDrawerButtons(): void {
    this.detachDrawerBindings()
    this.#drawerButtonSpecs.clear()
    this.#drawerButtonStates.clear()
    this.#drawerGroup = undefined
    this.#ui.setDrawerButtons([])
  }

  private setDrawerButtonState(key: string, active: boolean): void {
    this.#drawerButtonStates.set(key, active)
    this.#ui.setDrawerButtonState(key, active)
  }

  private detachDrawerBindings(): void {
    for (const key of this.#groupKeys) this.#ui.unbindDrawerAction(key)
    this.#groupKeys.clear()
    for (const key of this.#drawerButtonSpecs.keys()) {
      this.#ui.unbindDrawerAction(key)
    }
  }

  private rebuildDrawerBindings(): void {
    const buttons: DrawerButtonViewSpec[] = []
    for (const key of this.#groupKeys) this.#ui.unbindDrawerAction(key)
    this.#groupKeys.clear()
    const groups = new Set<string>()
    const navigate = (key: string, label: string, group?: string) => {
      this.#groupKeys.add(key)
      this.#ui.bindDrawerAction(key, () => {
        this.#drawerGroup = group
        this.rebuildDrawerBindings()
      })
      buttons.push({ key, label })
    }
    if (this.#drawerGroup) navigate('__drawerBack', '< Back')
    for (const spec of this.#drawerButtonSpecs.values()) {
      this.bindDrawerButton(spec)
      if (spec.group !== this.#drawerGroup) {
        if (!this.#drawerGroup && spec.group && !groups.has(spec.group)) {
          groups.add(spec.group)
          navigate(`__drawerGroup${groups.size}`, `${spec.group} >`, spec.group)
        }
        continue
      }
      buttons.push({
        key: spec.key,
        label: spec.label,
        kind: spec.kind,
        value: spec.value,
        options: spec.options,
        icon: spec.icon,
      })
    }

    this.#ui.setDrawerButtons(buttons)
    for (const [key, active] of this.#drawerButtonStates) {
      this.#ui.setDrawerButtonState(key, active)
    }
  }
}
