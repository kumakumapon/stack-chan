import type { StackchanContext } from 'capabilities'
import { suppressCompanionIdle } from 'companion-idle'
import { localize } from 'localization'
import type { MiniAppDefinition } from 'mini-app'
import Modules from 'modules'
import { Container, Label } from 'piu/MC'
import Preference from 'preference'
import Timer from 'timer'
import { ActionButton } from 'ui-controls'
import { uiStyles } from 'ui-theme'
import {
  buildTrick,
  readTrick,
  STUDIO_MOTIONS,
  STUDIO_REACTIONS,
  type Story,
  StorySession,
  type TrickStep,
} from 'workshop-model'
import { type WorkshopService, workshopFor } from 'workshop-service'

export function bundledStory(): Story {
  const scene = (id: string, choices: readonly { label: string; next: string }[]) => ({
    id,
    text: localize(`story.${id === 'forest' || id === 'sea' ? `scene-${id}` : id}`),
    choices,
  })
  return {
    version: 1,
    start: 'start',
    scenes: [
      scene('start', [
        { label: localize('story.forest'), next: 'forest' },
        { label: localize('story.sea'), next: 'sea' },
      ]),
      scene('forest', [
        { label: localize('story.help'), next: 'friends' },
        { label: localize('story.explore'), next: 'discovery' },
      ]),
      scene('sea', [
        { label: localize('story.help'), next: 'friends' },
        { label: localize('story.explore'), next: 'discovery' },
      ]),
      scene('friends', []),
      scene('discovery', []),
    ],
  }
}

export function createWorkshopApp(service: WorkshopService): MiniAppDefinition {
  const names = [...STUDIO_REACTIONS, ...STUDIO_MOTIONS] as string[]
  const titles = ['hello', 'dance', 'cheer', 'rest', 'thanks', 'surprise'].map((key) => localize(`trick.${key}`))
  // Keep the draft across a face preview. Only explicit save writes a slot.
  let steps: TrickStep[] = []
  let title = titles[0]
  let tone = 0
  let index = 0
  let slot = 0
  let cleanup: (() => void) | undefined
  service.context.lifecycle.onClose(() => cleanup?.())
  const key = () => `trick${slot}`
  const load = () => {
    const raw = Preference.get('sc_workshop', key())
    if (typeof raw !== 'string') return undefined
    try {
      return readTrick(raw)
    } catch {
      return undefined
    }
  }
  return {
    id: 'stackchan.workshop',
    title: localize('workshop.title'),
    icon: 'play',
    create() {
      const content = new Container(null, {
        name: 'workshop',
        left: 0,
        right: 0,
        top: 0,
        bottom: 0,
        skin: uiStyles().screen,
      })
      const release = suppressCompanionIdle(service.context)
      let closed = false,
        revision = 0,
        offset = 0
      let page = 'home',
        selected = '',
        error = ''
      let cancelReaction: (() => void) | undefined
      const story = new StorySession(bundledStory())
      const show = (next: string) => {
        page = next
        error = ''
        render()
      }
      const text = (name: string, string: string, top: number, height = 32) => {
        const lines: string[] = []
        let line = '',
          width = 0
        for (const char of string) {
          const size = char.charCodeAt(0) > 255 ? 2 : 1
          if (char === '\n' || width + size > 46) {
            lines.push(line)
            line = ''
            width = 0
          }
          if (char !== '\n') {
            line += char
            width += size
          }
        }
        if (line) lines.push(line)
        lines.slice(0, Math.max(1, Math.floor(height / 18))).forEach((string, index) => {
          content.add(
            new Label(null, {
              name: index ? `${name}:${index}` : name,
              string,
              left: 8,
              right: 8,
              top: top + index * 18 + 2,
              height: 18,
              style: uiStyles().body,
            }),
          )
        })
      }
      const button = (name: string, title: string, top: number, action: () => void) => {
        const current = revision
        const control = new ActionButton(
          {
            name,
            icon: 'play',
            label: title,
            onTap: () => {
              if (closed || current !== revision) return
              try {
                action()
              } catch {
                error = localize('workshop.failed')
                render()
              }
            },
          },
          { left: 8, right: 8, top, height: 30 },
        )
        if (control.first) control.first.coordinates = { ...control.first.coordinates, top: 0 }
        content.add(control)
      }
      const perform = (action: 'pair' | 'revoke' | 'read' | 'reply' | 'delete', id?: string) => {
        void service.act(action, id)
      }
      const play = () => {
        const robot = service.context
        const remote = robot.conversation.remoteSession
        if (
          robot.audio.isActive ||
          remote?.activationState === 'active' ||
          (remote && remote.state !== 'standby' && remote.state !== 'blocked') ||
          robot.reaction.status().active ||
          robot.performance.status().active
        )
          return show('busy')
        const value = buildTrick(title, steps, tone)
        if (!robot.performance.playStudio?.(value).ok) return show('busy')
        cleanup?.()
        const started = robot.performance.status().startedAt
        const owns = () => {
          const status = robot.performance.status()
          return status.active === 'studio' && status.startedAt === started
        }
        const stop = new ActionButton(
          {
            name: 'trickStop',
            icon: 'play',
            label: localize('trick.stop'),
            onTap: () => {
              if (owns()) robot.performance.cancel()
              cleanup?.()
            },
          },
          { left: 100, right: 100, bottom: 8, height: 40 },
        )
        robot.ui.showFace()
        robot.ui.addEffect(stop)
        const timer = Timer.repeat(() => {
          if (!owns()) cleanup?.()
        }, 100)
        cleanup = () => {
          cleanup = undefined
          Timer.clear(timer)
          robot.ui.removeEffect(stop)
        }
        if (tone && service.settings().sound) robot.audio.toneOwned?.(tone, 120)
      }
      const editor = () => {
        const row = (id: string, at: number, run: () => void, label = localize(`trick.${id}`)) =>
          button(`trick:${id}`, label, at * 33, run)
        const back = () => show('trick')
        const step = steps[index]
        const action = step && localize(`trick.${step.name}`)
        const position = `${index + 1}/${steps.length}`
        if (page === 'trick') {
          row(
            'slot',
            0,
            () => {
              slot = (slot + 1) % 3
              render()
            },
            `#${slot + 1}  ${load()?.title ?? localize('trick.empty')}`,
          )
          row('open', 1, () => {
            const saved = load()
            steps = saved?.steps ?? [{ name: 'greeting', durationMs: 3000 }]
            title = saved?.title ?? titles[slot]
            tone = saved?.tone ?? 0
            index = 0
            show('edit')
          })
          if (step) {
            row('resume', 2, () => show('edit'), `${localize('trick.resume')} ${title}`)
            row('play', 3, play)
            row('save', 4, () => show('confirm'))
          }
          row('home', 5, () => show('home'), localize('workshop.back'))
        } else if (page === 'edit') {
          row(
            'next',
            0,
            () => {
              index = (index + 1) % steps.length
              render()
            },
            `${position}  ${localize('trick.next')}`,
          )
          row(
            'change',
            1,
            () => {
              step.name = names[(names.indexOf(step.name) + 1) % names.length]
              render()
            },
            `${localize('trick.change')}  ${action}`,
          )
          row(
            'wait',
            2,
            () => {
              step.durationMs = step.durationMs === 5000 ? 3000 : step.durationMs + 1000
              render()
            },
            `${localize('trick.wait')}  ${step.durationMs / 1000}s`,
          )
          row('order', 3, () => show('order'))
          row('options', 4, () => show('options'))
          row('back', 5, back)
        } else if (page === 'order') {
          text('step', `${position}  ${action}`, 0)
          if (steps.length < 6)
            row('add', 1, () => {
              steps.splice(++index, 0, { name: 'nod', durationMs: 3000 })
              show('edit')
            })
          if (steps.length > 1) {
            row('move', 2, () => {
              steps.splice(index, 1)
              index = (index + 1) % (steps.length + 1)
              steps.splice(index, 0, step)
              show('edit')
            })
            row('remove', 3, () => {
              steps.splice(index, 1)
              index = Math.min(index, steps.length - 1)
              show('edit')
            })
          }
          row('resume', 5, () => show('edit'))
        } else if (page === 'options') {
          row(
            'name',
            0,
            () => {
              title = titles[(titles.indexOf(title) + 1) % titles.length]
              render()
            },
            `${localize('trick.name')}  ${title}`,
          )
          row(
            'tone',
            1,
            () => {
              tone = tone === 0 ? 660 : tone === 660 ? 880 : 0
              render()
            },
            `${localize('trick.tone')}  ${tone ? `${tone} Hz` : 'OFF'}`,
          )
          if (!service.settings().sound) text('mute', localize('trick.mute'), 72, 52)
          row('resume', 5, () => show('edit'))
        } else if (page === 'confirm') {
          text('confirm', `#${slot + 1}  ${title}  ${localize('trick.confirm')}`, 12, 54)
          row('save', 3, () => {
            Preference.set('sc_workshop', key(), JSON.stringify(buildTrick(title, steps, tone)))
            back()
          })
          row('cancel', 5, back)
        } else {
          text('busy', localize('trick.busy'), 10, 100)
          row('back', 5, back)
        }
      }
      const render = () => {
        if (closed) return
        revision++
        content.empty()
        if (page === 'home') {
          button('workshopStory', localize('workshop.story'), 0, () => show('story'))
          button('workshopInbox', localize('workshop.inbox'), 38, () => show('inbox'))
          button('workshopSettings', localize('workshop.settings'), 76, () => show('settings'))
          button('workshopTrick', localize('trick.title'), 114, () => show('trick'))
          text('workshopDeck', service.store.deck()?.title ?? localize('workshop.bundled'), 148, 44)
        } else if (page === 'settings') {
          const settings = service.settings()
          ;(['gestures', 'sound', 'pet', 'receiving'] as const).forEach((key, index) => {
            button(
              `workshop:${key}`,
              `${settings[key] ? '[x]' : '[ ]'} ${localize(`workshop.${key}`)}`,
              index * 34,
              () => service.set(key, !settings[key]),
            )
          })
          button('workshopHome', localize('workshop.back'), 140, () => show('home'))
        } else if (page === 'story') {
          const scene = story.current()
          text('storyText', scene.text, 0, 94)
          scene.choices.forEach((choice, index) => {
            button(`storyChoice:${index}`, choice.label, 96 + index * 32, () => {
              if (!story.choose(scene.id, index)) return
              cancelReaction?.()
              cancelReaction = service.react(story.current().choices.length ? 'thinking' : 'success')
              render()
            })
          })
          if (scene.choices.length === 0) text('storyEnd', localize('story.end'), 108, 30)
          button('storyRestart', localize('story.restart'), 164, () => {
            cancelReaction?.()
            story.restart()
            render()
          })
        } else if (page === 'inbox') {
          button('inboxList', `${localize('workshop.messages')} (${service.inbox.snapshot().length})`, 0, () => {
            offset = 0
            show('list')
          })
          button('inboxPair', localize('workshop.pair'), 38, () => show('pair'))
          button('inboxRevoke', localize('workshop.revoke'), 76, () => show('revoke'))
          button('inboxHome', localize('workshop.back'), 114, () => show('home'))
          text(
            'inboxStatus',
            service.settings().receiving ? localize('workshop.receiving') : localize('workshop.receiveOff'),
            154,
            30,
          )
        } else if (page === 'list') {
          const entries = service.inbox.snapshot()
          if (offset >= entries.length) offset = Math.max(0, entries.length - 3)
          if (!entries.length) text('inboxEmpty', localize('workshop.empty'), 10, 70)
          entries.slice(offset, offset + 3).forEach((entry, index) => {
            button(`inbox:${index}`, `${entry.read ? '' : '* '}${entry.sender}: ${entry.text}`, index * 38, () => {
              selected = entry.id
              show('message')
              perform('read', entry.id)
            })
          })
          button('inboxMore', localize('workshop.more'), 120, () => {
            offset = offset + 3 < entries.length ? offset + 3 : 0
            render()
          })
          button('inboxBack', localize('workshop.back'), 160, () => show('inbox'))
        } else if (page === 'message') {
          const entry = service.inbox.snapshot().find((entry) => entry.id === selected)
          text('inboxText', entry ? `${entry.sender}\n${entry.text}` : localize('workshop.empty'), 0, 94)
          if (entry?.kind === 'message')
            button('inboxReply', localize('workshop.thanks'), 96, () => perform('reply', selected))
          if (entry)
            button('inboxDelete', localize('workshop.delete'), 128, () => {
              perform('delete', selected)
              show('list')
            })
          button('inboxBack', localize('workshop.back'), 164, () => show('list'))
        } else if (page === 'pair') {
          text('pairHint', localize('workshop.pairHint'), 0, 68)
          content.add(
            new Label(null, {
              name: 'pairCode',
              string: service.pairCode || '------------',
              left: 8,
              right: 8,
              top: 70,
              height: 30,
              style: uiStyles().body,
            }),
          )
          button('pairCreate', localize('workshop.newCode'), 120, () => perform('pair'))
          button('pairBack', localize('workshop.back'), 164, () => show('inbox'))
        } else if (page === 'revoke') {
          text('revokeHint', localize('workshop.revokeHint'), 0, 94)
          button('revokeConfirm', localize('workshop.revoke'), 120, () => {
            perform('revoke')
            show('inbox')
          })
          button('revokeCancel', localize('workshop.back'), 164, () => show('inbox'))
        } else editor()
        if (error || (service.status && page !== 'story' && page !== 'message')) {
          content.empty()
          text('workshopError', error || localize('workshop.failed'), 20, 110)
          button('workshopErrorBack', localize('workshop.back'), 154, () => {
            service.status = ''
            show('home')
          })
        }
      }
      const unsubscribe = service.subscribe(render)
      render()
      return {
        content,
        dispose() {
          closed = true
          story.close()
          cancelReaction?.()
          unsubscribe()
          release()
        },
      }
    },
  }
}

export function installWorkshop(context: StackchanContext): void {
  const service = workshopFor(context)
  context.lifecycle.onClose(context.ui.miniApps.register(createWorkshopApp(service)))
  if (Modules.has('wasm-workshop-platform')) {
    const bridge = Modules.importNow('wasm-workshop-platform') as {
      installWasmWorkshop(service: WorkshopService, context: StackchanContext): void
    }
    bridge.installWasmWorkshop(service, context)
  }
}
