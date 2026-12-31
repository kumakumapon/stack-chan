import assert from 'node:assert/strict'
import test from 'node:test'
import { Claps } from './companion-sound.js'

function pcm(ms: number, amplitude = 0) {
  return new Uint8Array(new Int16Array(ms * 16).fill(amplitude).buffer)
}

test('PCM timing survives odd buffer splits and rejects ringing and long sounds', () => {
  const detector = new Claps('normal')
  detector.push(pcm(200, 6000))
  detector.push(pcm(400, 6000))
  detector.push(pcm(100))
  const pulse = pcm(30, -2100)
  detector.push(pulse.subarray(0, 17))
  detector.push(pulse.subarray(17))
  detector.push(pcm(60))
  detector.push(pcm(20, 5000))
  detector.push(pcm(290))
  detector.push(pcm(20, 5000))
  detector.push(pcm(100))
  assert.deepEqual(detector.beats, [
    { at: 710, strong: false },
    { at: 1110, strong: true },
  ])
  assert(!detector.done)
  detector.push(pcm(900))
  assert(detector.done)
})

test('sensitivity changes the threshold and four beats finish immediately', () => {
  for (const sensitivity of ['high', 'normal', 'low']) {
    const detector = new Claps(sensitivity)
    detector.push(pcm(300))
    for (const level of [900, 2000, 5000, 5000]) {
      detector.push(pcm(30, level))
      detector.push(pcm(210))
    }
    assert.equal(detector.beats.length, sensitivity === 'high' ? 4 : sensitivity === 'normal' ? 3 : 2)
    assert.equal(detector.done, sensitivity === 'high')
  }
})
