import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

// NASA Great Images, public domain. scikit-image v0.23.1 skimage/data/astronaut.png.
// 32x32 luminance samples at floor((x+30.5)*512/105), floor((y+7.5)*512/105).
// The alphabet encodes (77*R + 150*G + 29*B) >> 10.
const directory = fileURLToPath(new URL('../../host/modules/camera/__tests__/', import.meta.url))
const fixture = readFileSync(path.join(directory, 'frontal-face.txt'), 'utf8').replace(/\s/g, '')
const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'

test('the native locator finds shifted frontal faces in both byte orders and rejects controls', () => {
  const tmp = mkdtempSync(path.join(tmpdir(), 'face-'))
  try {
    const probe = path.join(tmp, 'probe')
    execFileSync('cc', ['-O2', '-std=c99', '-Wall', '-Werror', path.join(directory, 'face-probe.c'), '-o', probe])
    const run = (left, big, shuffle = false) => {
      const input = Buffer.alloc(1 + 160 * 120 * 2)
      input[0] = Number(big)
      for (let y = 0; y < 80; y++) {
        for (let x = 0; x < 80; x++) {
          const index = Math.floor(y / 2.5) * 32 + Math.floor(x / 2.5)
          const gray = alphabet.indexOf(fixture[shuffle ? (index * 521) % 1024 : index])
          const rgb = ((gray >> 1) << 11) | (gray << 5) | (gray >> 1)
          const offset = 1 + 2 * ((20 + y) * 160 + left + x)
          if (big) input.writeUInt16BE(rgb, offset)
          else input.writeUInt16LE(rgb, offset)
        }
      }
      const [hit, ms] = execFileSync(probe, { input, encoding: 'utf8' }).trim().split(' ').map(Number)
      console.log(`[face] QQVGA hit=${hit} host CPU ms/frame=${ms}`)
      return hit - 1
    }
    for (const left of [0, 40, 80]) {
      const pos = run(left, false)
      assert.equal(run(left, true), pos)
      assert(Math.abs((pos % 160) - left - 40) < 10)
      assert(Math.abs(Math.floor(pos / 160) - 60) < 10)
    }
    assert.equal(run(40, false, true), -1)
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
})
