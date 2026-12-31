import assert from 'node:assert/strict'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { resolveChromium, startPreview } from '../test-preview-server.mjs'
import { dragLcd, launcherRow, tapLauncherRow } from './lcd-test-helpers.mjs'

assert.ok(existsSync('simulator/mc.wasm'), 'build the WASM host first')
assert.ok(existsSync('mod-gallery/samples/stackchan-pet/stackchan-pet.xsa'), 'stage the Pet MOD first')
const { baseUrl, server } = await startPreview({ port: 8108 })
let browser
try {
  browser = await chromium.launch({
    executablePath: resolveChromium(),
    headless: true,
    args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  })
  for (const pet of [false, true]) {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } })
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', (error) => errors.push(error.message))
    await page.clock.install()
    await page.addInitScript(() => localStorage.setItem('stackchan.locale', 'ja'))
    if (pet) {
      await page.goto(`${baseUrl}/mod-gallery/`)
      await page
        .locator('[data-mod-id="sample.stackchan-pet"]')
        .getByRole('button', { name: 'シミュレーターで試す' })
        .click()
      await page.waitForURL(/\/simulator\/\?gallery=sample\.stackchan-pet/)
    } else await page.goto(`${baseUrl}/simulator/`)
    await page.getByRole('log').getByText('[main] checking mod override', { exact: false }).waitFor({ timeout: 15000 })
    const ready = page.getByRole('log').getByText('[main] app behaviors ready', { exact: false })
    for (let i = 0; i < 8 && (await ready.count()) === 0; i++) {
      await page.clock.runFor(2000)
      if ((await page.getByRole('log').innerText()).includes('XS abort')) break
    }
    assert((await ready.count()) > 0, `host must boot: ${await page.getByRole('log').innerText()} ${errors.join('; ')}`)
    await page.clock.runFor(3000)
    if (pet) await page.getByText(/適用済み/).waitFor({ timeout: 45000 })
    await page.clock.pauseAt(await page.evaluate(() => Date.now() + 100))
    const lcd = page.locator('canvas[aria-hidden="true"]')
    const tap = async (x, y) => {
      await lcd.evaluate(
        (canvas, { x, y }) => {
          const bounds = canvas.getBoundingClientRect()
          for (const type of ['mousedown', 'mouseup'])
            canvas.dispatchEvent(
              new MouseEvent(type, {
                clientX: bounds.left + x,
                clientY: bounds.top + y,
                bubbles: true,
              })
            )
        },
        { x, y }
      )
      await page.clock.runFor(70)
    }
    const open = async () => {
      await tap(160, 110)
      await tap(270, 22)
      await tapLauncherRow(page, tap, launcherRow('rhythm', pet))
    }
    const image = () => lcd.evaluate((canvas) => canvas.toDataURL('image/png'))
    const capture = async (name) =>
      writeFileSync(
        join(tmpdir(), `stackchan-rhythm-${pet ? 'pet' : 'host'}-${name}.png`),
        Buffer.from((await image()).split(',')[1], 'base64')
      )
    const padColor = () =>
      lcd.evaluate((canvas) => Array.from(canvas.getContext('2d').getImageData(16, 122, 1, 1).data))
    const won = async () => {
      const [r, g, b] = await padColor()
      if (!(g > r * 1.5 && g > b * 1.2)) await capture('failure')
      assert(g > r * 1.5 && g > b * 1.2, `successful rhythm turns the pad green: ${r},${g},${b}`)
    }
    const head = page.getByRole('button', { name: '頭をタップ', exact: true })
    if (!pet) {
      // The boot greeting owns the head until its final motion has finished.
      const idle = page.getByText('再生中: リアクション=なし パフォーマンス=なし', { exact: true })
      for (let i = 0; i < 16 && !(await idle.count()); i++) await page.clock.runFor(500)
      assert.equal(await idle.count(), 1, 'wait for the boot greeting to release the head')
      // Open Play > Our signal > Teach 3 beats on the simulated LCD.
      await tap(160, 110)
      await tap(298, 22)
      await page.clock.runFor(300)
      await tap(240, 22)
      await tap(240, 66)
      await tap(240, 110)
      await page.clock.runFor(400)
      const reply = async () => {
        await head.dispatchEvent('click')
        await page.clock.runFor(600)
        await head.dispatchEvent('click')
        await page.clock.runFor(900)
        await head.dispatchEvent('click')
        await page.clock.runFor(250)
      }
      await reply()
      const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('stackchan.workshop.sc_touch.state')))
      assert.equal(saved?.pattern?.length, 2, (await page.getByRole('log').innerText()).slice(-1800))
      assert.deepEqual(saved.history, [], 'teaching is separate from preferences')
      await page.clock.runFor(3200)
      await reply()
      const nod = page.getByText('再生中: リアクション=yes パフォーマンス=なし', { exact: true })
      // The simulator polls autonomous reaction status every 500 ms.
      for (let i = 0; i < 6 && !(await nod.count()); i++) await page.clock.runFor(100)
      assert.equal(await nod.count(), 1, (await page.getByRole('log').innerText()).slice(-1800))
      await capture('signal')
      await page.clock.runFor(3000)
      console.log('[Companion] LCD enrollment, head rhythm and nod passed')

      const input = async (name, ms) => {
        await page.getByRole('button', { name, exact: true }).dispatchEvent('click')
        await page.clock.runFor(ms)
      }
      const log = () => page.getByRole('log').innerText()
      await input('前方スワイプ', 2400)
      assert.match(await log(), /\[interaction\] look-touch-right/)
      await capture('stroke')
      await page.clock.runFor(2200)
      await input('左に抱っこ', 1500)
      assert.match(await log(), /\[carry\] lift/)
      for (const side of ['右に抱っこ', '左に抱っこ', '右に抱っこ', '左に抱っこ']) await input(side, 800)
      const sleepLog = await log()
      assert.match(sleepLog, /\[carry\] sleep/)
      assert.doesNotMatch(sleepLog.slice(sleepLog.lastIndexOf('[carry] lift')), /applyRotation|setTorque torque=1/)
      await capture('sleep')
      await input('頭をタップ', 800)
      const wakeLog = await log()
      assert.doesNotMatch(wakeLog.slice(wakeLog.lastIndexOf('[carry] sleep')), /applyRotation|setTorque torque=1/)
      await input('直立', 2500)
      assert.match(await log(), /\[carry\] land/)
      await page.clock.runFor(2500)
      console.log('[Companion] stroke, lift, rocking, sleep and landing passed')

      // Feed a real browser video track from the native probe's 32x32 fixture.
      // The permission mock never opens a camera on the machine running this test.
      const fixture = readFileSync('../firmware/host/modules/camera/__tests__/frontal-face.txt', 'utf8')
      const mockCamera = (sample) => {
        navigator.mediaDevices.getUserMedia = async () => {
          const canvas = document.createElement('canvas')
          canvas.width = 160
          canvas.height = 120
          const ctx = canvas.getContext('2d')
          const stream = canvas.captureStream(10)
          const [track] = stream.getVideoTracks()
          globalThis.followTrack = track
          ctx.fillStyle = 'black'
          ctx.fillRect(0, 0, 160, 120)
          const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
          for (let y = 0; y < 80; y++) {
            for (let x = 0; x < 80; x++) {
              const v = alphabet.indexOf(sample[Math.floor(y / 2.5) * 32 + Math.floor(x / 2.5)]) * 4
              ctx.fillStyle = `rgb(${v},${v},${v})`
              ctx.fillRect(x, y + 20, 1, 1)
            }
          }
          // Chromium can discard the first frame before video.play attaches.
          // Keep publishing the same pixels until the host stops its track.
          const frame = ctx.getImageData(0, 0, 160, 120)
          const publish = setInterval(() => {
            if (track.readyState === 'ended') return clearInterval(publish)
            track.requestFrame()
            ctx.putImageData(frame, 0, 0)
          }, 100)
          return stream
        }
      }
      await page.evaluate(mockCamera, fixture.replace(/\s/g, ''))
      // The drawer remembers Play from signal enrollment. Follow is its last action.
      await tap(160, 110)
      await tap(298, 22)
      await page.clock.runFor(300)
      for (let i = 0; i < 6; i++) await dragLcd(page, 218, 20, true, 240)
      await tap(240, 218)
      const state = () => page.evaluate(() => globalThis.followTrack?.readyState)
      assert.equal(await state(), 'live', (await log()).slice(-1500))
      const turn = /applyRotation y=0\.[0-9]+ .*time=0\.1\b/
      for (let i = 0; i < 50; i++) {
        await page.clock.runFor(100)
        // Video playback uses a separate clock from the simulated LCD.
        await page.waitForTimeout(60)
        const sessionLog = (await log()).split('[runtime-camera] start begin').at(-1)
        if (turn.test(sessionLog) || (await state()) === 'ended') break
      }
      const output = await log()
      assert.match(output.split('[runtime-camera] start begin').at(-1), turn, output.slice(-1800))
      await capture('follow')
      await tap(160, 214)
      await page.clock.runFor(300)
      assert.equal(await state(), 'ended', (await log()).slice(-1500))
      console.log('[Companion] camera track, native face location, turn and LCD stop passed')
    }
    await open()
    await capture('ready')
    const initial = await image()
    await tap(55, 200)
    await page.clock.runFor(550)
    const [r, g, b] = await padColor()
    assert(g > r * 1.5 && b > g, 'demonstration flashes cyan')
    await capture('cue')
    await page.clock.runFor(2200)
    // 600 ms between press edges, allowing the 70 ms spent delivering each tap.
    await tap(150, 145)
    await page.clock.runFor(530)
    await tap(150, 145)
    await page.clock.runFor(530)
    await tap(150, 145)
    await won()
    await capture('lcd-success')
    await tap(55, 200)
    await page.clock.runFor(3300)
    // Use the simulator's real head-touch bridge and recognizer, not direct game input.
    await head.dispatchEvent('click')
    await page.clock.runFor(600)
    await head.dispatchEvent('click')
    await page.clock.runFor(1200)
    await head.dispatchEvent('click')
    await page.clock.runFor(250)
    await won()
    await capture('head-success')
    // Third round begins with a long gap: deliberately tap too quickly.
    await tap(55, 200)
    await page.clock.runFor(4000)
    await tap(150, 145)
    await page.clock.runFor(200)
    await tap(150, 145)
    const wrong = await padColor()
    assert(wrong[0] > wrong[1] * 1.5, 'wrong rhythm turns the pad red')
    await capture('retry')
    await tap(270, 200) // mute
    await tap(150, 200) // replay the same round
    await page.clock.runFor(600)
    await tap(22, 22) // exit while demonstrating
    await page.clock.runFor(4000)
    await open()
    assert.equal(await image(), initial, 'reopening resets the game and sound switch')
    await tap(22, 22)
    assert.deepEqual(errors, [])
    await context.close()
    console.log(
      `[Rhythm Game] ${pet ? 'Pet coexistence' : 'standard host'}: LCD, head input, retry and disposal passed`
    )
  }
} finally {
  await browser?.close()
  server?.kill('SIGTERM')
}
