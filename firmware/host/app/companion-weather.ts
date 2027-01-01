import type { StackchanAppBehavior } from 'app-behavior'
import { SpeechBalloon } from 'effects/speech-balloon'
import { localize } from 'localization'
import { monotonicNow } from 'monotonic-clock'
import type { Content as UIEffect } from 'piu/MC'
import Preference from 'preference'
import Timer from 'timer'
import { readWeatherSettings, regions, type WeatherSettings, weatherError, weatherReport } from 'weather-model'
import { workshopFor } from 'workshop-service'

export function installWeather(
  robot: Parameters<NonNullable<StackchanAppBehavior['onContextCreated']>>[0],
  ready: (ownReaction: boolean, speaking: boolean) => boolean,
  quiet: () => boolean,
  speechSupported: boolean,
) {
  const label = (name: string) => localize(`weather.${name}`)
  const group = label('title')
  let settings = readWeatherSettings(undefined)
  try {
    settings = readWeatherSettings(Preference.get('sc_weather', 'state'))
  } catch {
    // Stay unconfigured when storage is unavailable.
  }

  let generation = 0
  let pending = false
  let until = 0
  let watch: ReturnType<typeof Timer.set> | undefined
  let balloon: UIEffect | undefined
  let reaction: { cancel(): boolean } | undefined
  let expression = ''
  let speaking = false
  const cancel = () => {
    generation++
    pending = false
    if (watch) Timer.clear(watch)
    watch = undefined
    if (balloon) robot.ui.removeEffect(balloon)
    balloon = undefined
    reaction?.cancel()
    reaction = undefined
    speaking = false
  }
  const available = () => ready(!!reaction && robot.reaction.status().active === expression, speaking)
  const show = (text: string, duration = 8000) => {
    if (balloon) robot.ui.removeEffect(balloon)
    balloon = new SpeechBalloon({ text })
    robot.ui.addEffect(balloon)
    until = monotonicNow() + duration
    if (!watch)
      watch = Timer.repeat(() => {
        if (monotonicNow() >= until || !available()) cancel()
      }, 150)
  }

  const check = async () => {
    if (pending || !available()) return
    cancel()
    const id = generation
    const region = settings.region
    if (!region) return show(label('choose'))
    pending = true
    show(label('loading'), 16000)
    try {
      const raw = await workshopFor(robot).request('weather', { region })
      if (id !== generation || !available()) return
      const report = weatherReport(raw, region, Date.now())
      if (report.status === 'failed') return show(label('failed'))
      const header = `${label(region)} ${label('at')} ${report.time} JST`
      if (report.status === 'stale') return show(`${header}\n${label('stale')}\nOpen-Meteo`)
      const message = label(report.advice)
      const details = `${label('chance')} ${report.rain}%  ${report.low}-${report.high} C`
      show(`${header}\n${details}\n${message}\nOpen-Meteo`)
      const name = report.advice === 'mild' ? 'happy-sparkle' : 'nose-boop'
      const result = robot.reaction.playOwned?.(name, { intensity: 0.2, restore: true })
      if (result?.ok) {
        reaction = result
        expression = name
      }
      trace(`[weather] displayed ${report.advice}\n`)
      const radio = robot.audio.webRadio?.state
      if (speechSupported && settings.speak && !quiet() && (!radio || radio === 'idle' || radio === 'error')) {
        speaking = true
        const done = () => {
          if (id === generation) speaking = false
        }
        void robot.audio.say(message).then(done, done)
      }
    } catch (error) {
      if (id === generation && available()) show(label(weatherError(error)))
    } finally {
      if (id === generation) pending = false
    }
  }

  const save = (next: WeatherSettings) => {
    cancel()
    try {
      Preference.set('sc_weather', 'state', JSON.stringify(next))
      settings = next
    } catch {
      robot.ui.closeDrawer()
      show(label('saveError'))
    }
  }
  robot.drawer.addDrawerButton({
    key: 'weather-check',
    group,
    label: label('check'),
    callback: () => {
      robot.ui.closeDrawer()
      void check()
    },
  })
  const registerRegion = () => {
    robot.drawer.addDrawerButton({
      key: 'weather-region',
      group,
      label: label('region'),
      kind: 'choice',
      value: settings.region || 'none',
      options: ['none', ...regions].map((value) => ({ value, label: label(value) })),
      callback: (_target, value) => {
        if (value === 'none') save(readWeatherSettings(undefined))
        else if (value && regions.includes(value)) save({ ...settings, region: value })
        registerRegion()
        robot.drawer.setDrawerButtonState('weather-triple', settings.triple)
        if (speechSupported) robot.drawer.setDrawerButtonState('weather-speak', settings.speak)
      },
    })
  }
  registerRegion()
  for (const key of ['triple', 'speak'] as const) {
    if (key === 'speak' && !speechSupported) continue
    robot.drawer.addDrawerButton({
      key: `weather-${key}`,
      group,
      label: label(key),
      kind: 'toggle',
      initialState: settings[key],
      callback: () => {
        if (settings.region) save({ ...settings, [key]: !settings[key] })
        else {
          robot.ui.closeDrawer()
          show(label('choose'))
        }
        robot.drawer.setDrawerButtonState(`weather-${key}`, settings[key])
      },
    })
  }
  return {
    cancel,
    active: () => !!balloon,
    triple: () => {
      if (!settings.triple) return false
      void check()
      return true
    },
  }
}
