// Run against the built scanner on localhost or HTTPS. Only the camera
// and orientation readings are simulated. The scanner captures the stream.
import assert from 'node:assert/strict'
import { mkdir, readFile } from 'node:fs/promises'
import { chromium, webkit } from 'playwright'

const url = new URL(process.env.SCANNER_URL || 'http://127.0.0.1:4178/')
url.hash = 'free'
const out = 'output/playwright'
await mkdir(out, { recursive: true })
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
    await page.waitForSelector('#offline[data-state="ready"]', { state: 'attached', timeout: 60000 })
    await page.context().setOffline(true)
    await page.evaluate(async (source) => {
      const moduleURL = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }))
      const { flowerPhoto } = await import(moduleURL)
      URL.revokeObjectURL(moduleURL)
      const frames = Array.from({ length: 36 }, (_, i) => {
        const { data, width, height } = flowerPhoto(i, 36)
        return new ImageData(data, width, height)
      })
      const canvas = document.createElement('canvas')
      canvas.width = frames[0].width
      canvas.height = frames[0].height
      const ctx = canvas.getContext('2d')
      window.cameraCanvas = canvas
      window.frame = 0
      window.cameraTimer = setInterval(() => {
        ctx.putImageData(frames[window.frame % 36], 0, 0)
        const event = new DeviceOrientationEvent('deviceorientation')
        Object.assign(event, { alpha: (360 - 10 * window.frame) % 360, beta: 66, gamma: 0, absolute: false })
        window.dispatchEvent(event)
      }, 50)
    }, garden)

    const move = (i) =>
      page.evaluate((i) => {
        window.frame = i
      }, i)
    const count = () => page.locator('#guided-count').evaluate((el) => parseInt(el.textContent, 10))
    const waitForCount = (n) =>
      page.waitForFunction((n) => parseInt(document.querySelector('#guided-count').textContent, 10) === n, n)
    const start = async () => {
      await page.click('#live-scan')
      await page.waitForSelector('#guided')
      await page.waitForFunction(() => document.querySelector('#guided-video').readyState >= 2)
      await page.waitForSelector('#start-live:enabled')
    }
    const stopped = async () => {
      await page.locator('#guided').waitFor({ state: 'hidden' })
      await page.waitForFunction(() => window.streams.length && window.streams.every((s) => !s.active))
    }
    await start()
    await page.click('#cancel-live')
    await stopped()
    assert.equal(await page.locator('#strip button').count(), 0)

    await start()
    await page.click('#start-live')
    await waitForCount(1)
    assert.ok(await page.evaluate(() => window.permissionRequests > 0))
    // Several inspection periods at the same position must yield one photo.
    await page.waitForTimeout(1200)
    assert.equal(await count(), 1)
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
        await page.waitForFunction(() =>
          /left|right|gap/i.test(document.querySelector('#guided-hint').textContent),
        )
        const marker = await page
          .locator('#guided-ring circle')
          .last()
          .evaluate((el) => [Number(el.getAttribute('cx')), Number(el.getAttribute('cy'))])
        // At 0..-110 degrees the gap opens at the upper right of the ring.
        assert.ok(marker[0] > 46 && marker[1] < 46, 'Gap marker should point into the unscanned arc')
        await shot('partial')
        await page.click('#pause-live')
        await move(i)
        await page.waitForTimeout(1100)
        assert.equal(await count(), i)
        await page.click('#pause-live')
      } else await move(i)
      // Advance only once the scanner acknowledges the current angle.
      await waitForCount(i + 1)
    }
    await move(36)
    await page.waitForFunction(() => /lap covered/i.test(document.querySelector('#guided-count').textContent))
    await shot('complete')
    assert.equal(await count(), 36)
    await page.click('#finish-live')
    await stopped()
    await page.waitForSelector('#build:enabled')
    assert.equal(await page.locator('#strip button').count(), 36)
    assert.equal(await page.textContent('#error'), '')
    assert.deepEqual(errors, [])
    console.log(id, 'offline live scan, cancel, stationary hold, preview, pause, full lap and cleanup passed')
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
