// Run with a local scanner server. The browser receives rendered camera
// frames only. Its worker must detect the markers and build the real preview.
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { chromium, webkit } from 'playwright'
import { examplePhoto } from '../web/example.js'

const url = process.env.SCANNER_URL || 'http://127.0.0.1:4178/'
const out = 'output/playwright'
await mkdir(out, { recursive: true })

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
  page.on('pageerror', (err) => errors.push(err.message))
  const shot = (name) => page.screenshot({ path: out + '/' + id + '-preview-' + name + '.png', scale: 'css' })
  const overlay = page.locator('#camera-overlay')
  const toggle = page.locator('#toggle-camera-model')
  const waitForCount = (n) =>
    page.waitForFunction((n) => parseInt(document.querySelector('#shot-label').textContent, 10) === n, n)
  const stopped = async (n) => {
    await page.locator('#live').waitFor({ state: 'hidden' })
    await page.waitForFunction(
      () =>
        window.streams.length &&
        window.streams.every((s) => !s.active) &&
        !document.querySelector('#live video').srcObject,
    )
    assert.equal(await overlay.evaluate((c) => c.width + c.height), 0)
    assert.equal(await page.locator('#strip button').count(), n)
  }
  const checkPreview = async (n, mat) => {
    await page.waitForFunction((n) => {
      const c = document.querySelector('#camera-overlay')
      if (Number(c.dataset.views) !== n || c.width !== window.frame.width || c.height !== window.frame.height)
        return false
      const { data } = c.getContext('2d').getImageData(0, 0, c.width, c.height)
      // The rabbit is orange, while its background and markers are grayscale.
      // Count translucent mesh pixels only, ignoring any opaque mask outline.
      let fill = 0,
        rabbit = 0,
        overlap = 0
      for (let k = 0; k < data.length; k += 4) {
        const subject = window.frame.data[k] > window.frame.data[k + 1] + 40
        if (subject) rabbit++
        if (data[k + 3] > 0 && data[k + 3] < 255) {
          fill++
          if (subject) overlap++
        }
      }
      return fill > 10000 && overlap / (rabbit + fill - overlap) > 0.6
    }, n)
    const box = await overlay.boundingBox()
    const video = await page.locator('#live video').boundingBox()
    const side = Math.min(video.width, video.height)
    assert.ok(Math.abs(box.width - (mat ? video.width : side)) < 2)
    assert.ok(Math.abs(box.height - (mat ? video.height : side)) < 2)
    assert.ok(Math.abs(box.x + box.width / 2 - video.x - video.width / 2) < 2)
    assert.ok(Math.abs(box.y + box.height / 2 - video.y - video.height / 2) < 2)
  }
  try {
    await page.addInitScript(() => {
      window.streams = []
      const getUserMedia = async () => {
        const stream = window.cameraSource.captureStream(15)
        window.streams.push(stream)
        return stream
      }
      Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia } })
    })
    await page.goto(url)
    await page.waitForSelector('#diagram>svg', { state: 'attached' })
    for (const mat of [true, false]) {
      const mode = mat ? 'mat' : 'turn'
      await page.click('#' + mode)
      if (!mat) await page.selectOption('#steps', '8')
      await page.evaluate((mat) => {
        const canvas = (window.cameraSource = document.createElement('canvas'))
        canvas.width = mat ? 960 : 768
        // Add margins to the turntable source to exercise its square crop.
        canvas.height = mat ? 720 : 1152
        const ctx = canvas.getContext('2d')
        window.frame = null
        window.cameraTimer = setInterval(() => {
          ctx.fillStyle = '#eee'
          ctx.fillRect(0, 0, canvas.width, canvas.height)
          if (window.frame) ctx.putImageData(window.frame, 0, (canvas.height - window.frame.height) / 2)
        }, 60)
      }, mat)
      const move = async (i) => {
        const image = i < 0 ? null : examplePhoto(i, mat ? 16 : 8, mat)
        await page.evaluate(
          (data) => {
            const source = window.cameraSource
            window.frame =
              data &&
              new ImageData(
                Uint8ClampedArray.from(atob(data), (v) => v.charCodeAt(0)),
                source.width,
              )
          },
          image && Buffer.from(image.data.buffer).toString('base64'),
        )
        // Allow two fresh video frames before each fixed-angle shutter press.
        if (!mat) await page.waitForTimeout(250)
      }
      await page.click('#camera')
      await page.waitForFunction(() => document.querySelector('#live video').readyState >= 2)
      for (let i = 0; i < 3; i++) {
        await move(i)
        if (!mat) await page.click('#shutter')
        await waitForCount(i + 1)
      }
      if (!mat) {
        assert.match(await page.textContent('#camera-hint'), /45° clockwise/)
        await move(3)
      }
      await checkPreview(3, mat)
      await toggle.click()
      assert.equal(await overlay.isVisible(), false)
      await toggle.click()
      assert.equal(await overlay.isVisible(), true)
      if (mat) {
        await page.click('#pause-camera')
        await move(-1)
        await page.waitForFunction(() => {
          const c = document.querySelector('#camera-overlay')
          return !c.getContext('2d').getImageData(0, 0, c.width, c.height).data.some(Boolean)
        })
        await move(3)
        await checkPreview(3, mat)
        await waitForCount(3)
      }
      await page.click('#shutter')
      await waitForCount(4)
      if (!mat) await move(4)
      await checkPreview(4, mat)
      await shot(mode)
      for (const [width, height] of [
        [320, 568],
        [844, 390],
        [390, 844],
      ]) {
        await page.setViewportSize({ width, height })
        await page.waitForTimeout(180)
        await checkPreview(4, mat)
        const fits = await page
          .locator('#live')
          .evaluate((el) => el.scrollHeight <= el.clientHeight + 1 && el.scrollWidth <= el.clientWidth + 1)
        if (!fits) await shot(mode + '-' + width)
        assert.ok(fits, mode + ' camera controls should fit at ' + width + '×' + height)
      }
      await page.click('#done-camera')
      await stopped(4)
      await page.click('#camera')
      await checkPreview(4, mat)
      if (mat) {
        await move(0)
        await checkPreview(4, mat)
        await waitForCount(4)
        await page.click('#done-camera')
        await stopped(4)
        page.once('dialog', (dialog) => dialog.accept())
        await page.click('#clear')
      } else {
        for (let i = 4; i < 8; i++) {
          if (i > 4) await move(i)
          await page.click('#shutter')
          await waitForCount(i + 1)
        }
        await stopped(8)
        await page.waitForSelector('#build:enabled')
      }
      await page.evaluate(() => clearInterval(window.cameraTimer))
      assert.deepEqual(errors, [])
      console.log(id, mode, 'live overlay, registration, toggle, resume and cleanup passed')
    }
  } catch (error) {
    console.error(id, errors, await page.locator('#shot-label,#camera-hint,#error').allTextContents())
    await shot('failure')
    throw error
  } finally {
    await browser.close()
  }
}

if (!process.argv.includes('--webkit')) await check(chromium)
if (!process.argv.includes('--chromium')) await check(webkit)
