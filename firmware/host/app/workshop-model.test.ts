import assert from 'node:assert/strict'
import { dirname, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { writeAliasPackage } from '../modules/testing/node-alias-package.js'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
writeAliasPackage(root, 'quiz', resolve(root, 'app/quiz.js'))
writeAliasPackage(root, 'workshop-model', resolve(root, 'app/workshop-model.js'))
const { buildTrick, parseQuizDeck, readTrick, StorySession, validateStory } = await import('./workshop-model.js')
const validateStudio: typeof import('./workshop-model.js').validateStudio = (await import('./workshop-model.js'))
  .validateStudio

test('quiz import validates before replacing any saved deck', () => {
  const questions = ['a', 'b', 'c'].map((id) => ({
    id,
    prompt: '1+1?',
    choices: ['2', '3'],
    answer: 0,
    explanation: '2',
  }))
  const deck = { version: 1, id: 'math', title: 'Math', questions }
  assert.equal(parseQuizDeck(JSON.stringify(deck)).questions.length, 3)
  assert.throws(() => parseQuizDeck(JSON.stringify({ ...deck, questions: [...questions, questions[0]] })))
  assert.throws(() => parseQuizDeck(JSON.stringify({ ...deck, version: 2 })))
  assert.throws(() => parseQuizDeck(' '.repeat(20001)))
  assert.throws(
    () =>
      parseQuizDeck(JSON.stringify({ ...deck, questions: questions.map((q) => ({ ...q, prompt: '熊'.repeat(80) })) })),
    /fit the device screen/,
  )
  assert.throws(
    () =>
      parseQuizDeck(
        JSON.stringify({ ...deck, questions: questions.map((q) => ({ ...q, choices: ['熊'.repeat(36), 'はい'] })) }),
      ),
    /fit the device screen/,
  )
})

test('story reaches both endings, rejects invalid graphs and ignores closed/stale choices', () => {
  const story = {
    version: 1 as const,
    start: 'start',
    scenes: [
      {
        id: 'start',
        text: 'Choose',
        choices: [
          { label: 'A', next: 'a' },
          { label: 'B', next: 'b' },
        ],
      },
      { id: 'a', text: 'A', choices: [] },
      { id: 'b', text: 'B', choices: [] },
    ],
  }
  const session = new StorySession(story)
  assert.equal(session.choose('start', 0), true)
  assert.equal(session.current().id, 'a')
  assert.equal(session.choose('start', 1), false)
  session.restart()
  session.choose('start', 1)
  assert.equal(session.current().id, 'b')
  session.close()
  session.restart()
  assert.equal(session.current().id, 'b')
  assert.throws(
    () =>
      validateStory({
        ...story,
        scenes: [{ ...story.scenes[0], choices: [{ label: 'Loop', next: 'start' }] }, ...story.scenes.slice(1)],
      }),
    /cycle/,
  )
  assert.throws(() => validateStory({ ...story, start: 'missing' }), /missing/)
})

test('studio bounds names, raw commands, order, cue count, spacing and duration', () => {
  const timeline = {
    version: 1,
    title: 'Hello',
    durationMs: 3000,
    cues: [
      { at: 0, motion: 'nod' },
      { at: 1500, reaction: 'success' },
    ],
  }
  validateStudio(timeline)
  for (const value of [
    { ...timeline, durationMs: 30001 },
    { ...timeline, cues: Array(33).fill({ at: 0, motion: 'nod' }) },
    { ...timeline, cues: [{ at: 0, head: { yaw: 999 } }] },
    {
      ...timeline,
      cues: [
        { at: 0, motion: 'nod' },
        { at: 100, reaction: 'success' },
      ],
    },
    { ...timeline, cues: [{ at: 2900, motion: 'nod' }] },
    { ...timeline, cues: [{ at: 0, reaction: 'unknown' }] },
  ])
    assert.throws(() => validateStudio(value))
})

test('device tricks preserve ordering, waits and start sound within the studio limits', () => {
  const steps = [
    { name: 'nod', durationMs: 4000 },
    { name: 'delighted', durationMs: 3000 },
  ]
  const value = buildTrick('Hello', steps, 660)
  validateStudio(value)
  assert.deepEqual(value.cues, [
    { at: 0, motion: 'nod' },
    { at: 4000, reaction: 'delighted' },
  ])
  assert.deepEqual(readTrick(JSON.stringify(value)), { title: 'Hello', steps, tone: 660 })
  const full = Array(6).fill({ name: 'greeting', durationMs: 5000 })
  assert.equal(buildTrick('Dance', full, 0).durationMs, 30000)
  assert.throws(() => buildTrick('Dance', [...full, steps[0]], 0))
  assert.throws(() => buildTrick('Dance', [{ name: 'unknown', durationMs: 3000 }], 0))
  assert.throws(() => readTrick(JSON.stringify({ ...value, tone: 12000 })))
  assert.throws(() => readTrick('{'))
})
