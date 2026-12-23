// Run against the built scanner on localhost or HTTPS. Only the camera
// and orientation readings are simulated. The scanner captures the stream.
import assert from 'node:assert/strict'
import { mkdir, readFile } from 'node:fs/promises'
import { chromium, webkit } from 'playwright'
import { diameter } from '../web/freehand.js'

const url = new URL(process.env.SCANNER_URL || 'http://127.0.0.1:4178/')
url.hash = 'free'
const out = 'output/playwright'
await mkdir(out, { recursive: true })
const passes = process.argv.includes('--passes')
const fallback = process.argv.includes('--fallback')
const gap = process.argv.includes('--gap') ? 18 : null
const garden = await readFile('web/flower-example.js', 'utf8')

async function check(type) {
  const id = type.name()
  const browser = await type.launch()
  const page = await browser.newPage({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  })
  page.setDefaultTimeout(12000)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  const shot = (name) =>
    page.screenshot({ path: out + '/' + id + '-live-' + name + '.png', fullPage: true, scale: 'css' })
  try {
    // Install before the page evaluates its camera and motion capability checks.
    await page.addInitScript(() => {
      window.permissionRequests = 0
      window.streams = []
      class Orientation extends Event {
        static async requestPermission() {
          window.permissionRequests++
          return 'granted'
        }
      }
      Object.defineProperty(window, 'DeviceOrientationEvent', { value: Orientation })
      const getUserMedia = async () => {
        const stream = window.cameraCanvas.captureStream(15)
        window.streams.push(stream)
        return stream
      }
      Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia } })
    })
    await page.goto(url.href)
    await page.waitForSelector('#live-scan')
    await page.evaluate(
      async ({ source, fallback, gap }) => {
        const moduleURL = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }))
        const { flowerPhoto } = await import(moduleURL)
        URL.revokeObjectURL(moduleURL)
        let elevation = 24
        // A featureless orange ball against a plain backdrop gives a usable
        // outline but too few visual matches. Vary exposure and sensor noise.
        function plain(i, size = 512) {
          let seed = 881 + i
          const pixels = new ImageData(size, size)
          for (let k = 0; k < size * size; k++) {
            const x = (k % size) - size / 2,
              y = Math.floor(k / size) - size / 2
            seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
            const light = (i % 2) * 18 + (seed >>> 28) - 8
            const inside = x * x + y * y < 138 * 138
            pixels.data[k * 4] = (inside ? 218 : 178) + light
            pixels.data[k * 4 + 1] = (inside ? 78 : 178) + light
            pixels.data[k * 4 + 2] = (inside ? 24 : 178) + light
            pixels.data[k * 4 + 3] = 255
          }
          return pixels
        }
        const generate = () =>
          Array.from({ length: 36 }, (_, i) => {
            if (fallback) return plain(i)
            const { data, width, height } = flowerPhoto(i, 36, undefined, elevation)
            return new ImageData(data, width, height)
          })
        let frames = generate()
        window.changeHeight = (e) => {
          elevation = e
          frames = generate()
          window.frame = 0
        }
        const canvas = document.createElement('canvas')
        canvas.width = frames[0].width
        canvas.height = frames[0].height
        const ctx = canvas.getContext('2d')
        // On the first lap only, obstruct the camera at one heading with a
        // different subject that still has a clean, centered outline.
        const obstruction = gap === null ? null : plain(gap, canvas.width)
        window.cameraCanvas = canvas
        window.frame = 0
        window.cameraTimer = setInterval(() => {
          ctx.putImageData(window.frame === gap ? obstruction : frames[window.frame % 36], 0, 0)
          const event = new DeviceOrientationEvent('deviceorientation')
          Object.assign(event, {
            alpha: (360 - 10 * (window.frame % 36)) % 360,
            beta: 90 - elevation,
            gamma: 0,
            absolute: false,
          })
          window.dispatchEvent(event)
        }, 50)
      },
      { source: garden, fallback, gap },
    )

    const move = (i) =>
      page.evaluate((i) => {
        window.frame = i
      }, i)
    const count = () => page.locator('#guided-count').evaluate((el) => parseInt(el.textContent, 10))
    const green = page.locator('#guided-ring path[stroke="#278362"]')
    const checkCoverage = async (n) => {
      assert.equal(await green.count(), n)
      assert.equal(await page.textContent('#guided-ring text'), String(n))
      if (n < 36) {
        assert.doesNotMatch(await page.textContent('#guided-count'), /lap covered/i)
        assert.doesNotMatch(await page.textContent('.height-bands .current'), /✓/)
      }
    }
    const waitForCount = (n) =>
      page.waitForFunction((n) => parseInt(document.querySelector('#guided-count').textContent, 10) === n, n)
    const start = async () => {
      await page.tap('#live-scan')
      await page.waitForSelector('#guided')
      await page.waitForFunction(() => document.querySelector('#guided-video').readyState >= 2)
      await page.waitForSelector('#start-live:enabled')
    }
    const stopped = async () => {
      await page.locator('#guided').waitFor({ state: 'hidden' })
      await page.waitForFunction(() => window.streams.length && window.streams.every((s) => !s.active))
    }
    if (passes) await page.evaluate(() => window.changeHeight(16))
    await start()
    await page.tap('#cancel-live')
    await stopped()
    assert.equal(await page.locator('#strip button').count(), 0)

    await start()
    await page.tap('#start-live')
    await waitForCount(1)
    assert.ok(await page.evaluate(() => window.permissionRequests > 0))
    // Several inspection periods at the same position must yield one photo.
    await page.waitForTimeout(1200)
    assert.equal(await count(), 1)
    await checkCoverage(0)
    for (let i = 1; i < 36; i++) {
      if (i === 12) {
        await page.waitForSelector('#overlay')
        await page.waitForFunction(() => {
          const canvas = document.querySelector('#overlay')
          if (!(Number(canvas.dataset.views) >= 4) || !canvas.width || !canvas.height) return false
          // The outline is opaque. Require a substantial translucent mesh.
          const { data } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height)
          let fill = 0
          for (let k = 3; k < data.length; k += 4) if (data[k] > 0 && data[k] < 255) fill++
          return fill > 1000
        })
        if (fallback) await checkCoverage(0)
        else {
          await page.waitForFunction(() =>
            /left|right|gap/i.test(document.querySelector('#guided-hint').textContent),
          )
          const marker = await page
            .locator('#guided-ring circle')
            .last()
            .evaluate((el) => [Number(el.getAttribute('cx')), Number(el.getAttribute('cy'))])
          // At -90..-200 degrees the gap opens at the upper right of the ring.
          assert.ok(marker[0] > 46 && marker[1] < 46, 'Gap marker should point into the unscanned arc')
        }
        await shot('partial')
        await page.tap('#pause-live')
        await move(i)
        await page.waitForTimeout(1100)
        assert.equal(await count(), i)
        await page.tap('#pause-live')
      } else await move(i)
      // Advance only once the scanner acknowledges the current angle.
      await waitForCount(i + 1)
      if (i === 1) await checkCoverage(fallback ? 0 : 2)
      if (i === gap) await checkCoverage(i)
    }
    if (gap !== null) {
      await checkCoverage(35)
      // Frame 18 is at azimuth +90°, the ninth 10° step from the right.
      const missed = page.locator('#guided-ring path').nth(9)
      assert.notEqual(await missed.getAttribute('stroke'), '#278362')
      await shot('gap')
      await move(36 + gap)
      await waitForCount(37)
      await checkCoverage(36)
      assert.equal(await missed.getAttribute('stroke'), '#278362')
      assert.match(await page.textContent('#guided-count'), /lap covered/i)
      await shot('recovered')
      await page.tap('#finish-live')
      await stopped()
      assert.equal(await page.locator('#strip button').count(), 37)
      await page.tap('#build')
      await page.locator('#busy').waitFor({ state: 'hidden', timeout: 180000 })
      assert.equal(await page.textContent('#error'), '')
      assert.equal(await page.innerText('#model-name'), 'Scan preview')
      await page.tap('#back')
      const photos = page.locator('#strip button')
      assert.equal(await photos.nth(gap).getAttribute('data-status'), 'unused')
      assert.match(await photos.last().getAttribute('data-status'), /^(used|aligned)$/)
      await start()
      await page.waitForSelector('#band-0.current')
      assert.equal(await missed.getAttribute('stroke'), '#278362')
      await page.tap('#cancel-live')
      await stopped()
      assert.deepEqual(errors, [])
      console.log(id, 'unmatched angle left a gap and a matching retake filled it through reconstruction')
      return
    }
    if (fallback) await checkCoverage(0)
    else {
      await move(36)
      await page.waitForFunction(() =>
        /lap covered/i.test(document.querySelector('#guided-count').textContent),
      )
      await checkCoverage(36)
    }
    await shot(fallback ? 'unmatched' : 'complete')
    if (!passes) {
      for (const [width, height] of [
        [320, 568],
        [844, 390],
        [390, 844],
      ]) {
        await page.setViewportSize({ width, height })
        await page.waitForTimeout(180)
        const fits = await page
          .locator('#guided')
          .evaluate((el) => el.scrollHeight <= el.clientHeight + 1 && el.scrollWidth <= el.clientWidth + 1)
        if (!fits) await shot('layout-' + width)
        assert.ok(fits, 'Live scan controls should fit at ' + width + '×' + height)
      }
    }
    assert.equal(await count(), 36)
    if (passes) {
      for (const [band, elevation] of [
        [1, 42],
        [2, -12],
      ]) {
        if (band === 2) {
          await page.tap('#finish-live')
          await stopped()
          await start()
          await page.tap('#start-live')
        }
        // Follow the guidance to change height gradually without stopping
        // the orbit. These intermediate views link visual features across laps.
        await page.evaluate((e) => window.changeHeight(e), band === 1 ? 29 : 3)
        const before = 36 * band + 5 * (band - 1)
        await waitForCount(before + 1)
        for (let i = 1; i < 5; i++) {
          await move(i)
          await waitForCount(before + 1 + i)
        }
        await page.evaluate((e) => window.changeHeight(e), elevation)
        await waitForCount(41 * band + 1)
        await page.waitForSelector('#band-' + band + '.current')
        await checkCoverage(1)
        await shot('height-' + band)
        for (let i = 1; i < 36; i++) {
          await move(i)
          await waitForCount(41 * band + i + 1)
        }
        assert.match(await page.textContent('#band-' + band), /36 ✓/)
        await checkCoverage(36)
        // The ring updates as soon as a photo matches, before meshing finishes.
        await page.waitForSelector('#overlay[data-views="' + (41 * band + 36) + '"]')
        console.log(id, 'captured', 41 * band + 36, 'views')
      }
      await shot('all')
    }
    await page.tap('#finish-live')
    await stopped()
    await page.waitForSelector('#build:enabled')
    assert.equal(await page.locator('#strip button').count(), passes ? 118 : 36)
    if (passes) {
      assert.deepEqual(await page.locator('#pass-list button').allTextContents(), [
        'Side · 46',
        'Top · 36',
        'Below · 36',
      ])
      await page.tap('[data-pass="1"]')
      assert.match(await page.textContent('#frame-label'), /42 · Top/)
      await page.waitForSelector('[data-pass="1"][aria-pressed="true"]')
      await shot('review')
      page.on('console', (m) => {
        if (m.text().startsWith('build:')) console.log(id, new Date().toISOString(), m.text())
      })
      await page.evaluate(() =>
        new MutationObserver(() =>
          console.log('build: ' + document.getElementById('task').textContent),
        ).observe(document.getElementById('task'), { childList: true }),
      )
      await page.tap('#build')
      await page.locator('#busy').waitFor({ state: 'hidden', timeout: 360000 })
      console.log(id, await page.textContent('#quality-note'), await page.textContent('#error'))
      assert.match(await page.textContent('#quality-note'), /across 3 passes/)
      assert.equal(await page.textContent('#error'), '')
      await page.fill('#height', '94')
      const saved = page.waitForEvent('download')
      await page.tap('#save')
      const stl = await readFile(await (await saved).path())
      assert.ok(stl.readUInt32LE(80) > 1000)
      assert.equal(stl.length, 84 + 50 * stl.readUInt32LE(80))
      const vertices = new Float32Array(9 * stl.readUInt32LE(80))
      for (let i = 0; i < vertices.length; i++)
        vertices[i] = stl.readFloatLE(96 + 50 * Math.floor(i / 9) + 4 * (i % 9))
      assert.ok(Math.abs(diameter(vertices) - 94) < 0.001)
      await shot('three-pass-stl')
      await page.tap('#back')
      await page.tap('[data-pass="1"]')
      page.once('dialog', (d) => d.accept())
      await page.tap('#drop-pass')
      assert.equal(await page.locator('#strip button').count(), 82)
      assert.deepEqual(await page.locator('#pass-list button').allTextContents(), ['Side · 46', 'Below · 36'])
    }
    if (!passes) {
      await start()
      await page.evaluate(() => window.changeHeight(-12))
      await page.waitForSelector('#band-2.current')
      await page.tap('#start-live')
      await waitForCount(37)
      page.once('dialog', (d) => d.accept())
      await page.tap('#cancel-live')
      await stopped()
      assert.equal(await page.locator('#strip button').count(), 36)
      assert.deepEqual(await page.locator('#pass-list button').allTextContents(), ['Side · 36'])
    }
    if (fallback) {
      await page.tap('#build')
      await page.locator('#busy').waitFor({ state: 'hidden', timeout: 120000 })
      assert.equal(await page.innerText('#model-name'), 'Approximate model')
      assert.match(await page.innerText('#quality-note'), /phone orientation/)
      await page.fill('#height', '50')
      const saved = page.waitForEvent('download')
      await page.tap('#save')
      const stl = await readFile(await (await saved).path())
      assert.ok(stl.readUInt32LE(80) > 1000)
      await shot('approximate')
      console.log(id, 'automatic live fallback and STL passed')
    }
    assert.equal(await page.textContent('#error'), '')
    assert.deepEqual(errors, [])
    console.log(id, 'live scan, cancel, stationary hold, preview, pause, full lap and cleanup passed')
  } catch (error) {
    console.error(id, errors, await page.locator('#guided-count,#guided-hint,#error').allTextContents())
    await shot('failure')
    throw error
  } finally {
    await browser.close()
  }
}

if (!process.argv.includes('--webkit')) await check(chromium)
if (!process.argv.includes('--chromium')) await check(webkit)
