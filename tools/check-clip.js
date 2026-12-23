// Run with npm run phone or npm start in another terminal. Set SCANNER_URL to
// the LAN address to exercise the native recording picker. Use --reuse to
// repeat the tests with the generated MP4. No camera or ffmpeg is needed.
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { chromium, webkit } from 'playwright'
import { examplePhoto } from '../web/example.js'

const out = 'output/playwright'
const clip = out + '/orbit.mp4'
const url = process.env.SCANNER_URL || 'http://127.0.0.1:4178'

// Encode the generated camera views through a real browser H.264 encoder.
// Hold each angle for multiple samples and mix in blank, untrackable frames.
async function record(browser) {
  const page = await browser.newPage()
  await page.route('http://localhost/**', (route) => {
    const path = new URL(route.request().url()).pathname
    if (path === '/')
      return route.fulfill({ contentType: 'text/html', body: '<canvas width="720" height="1280"></canvas>' })
    const frame = examplePhoto(Number(path.slice(1)), 16)
    return route.fulfill({ contentType: 'application/octet-stream', body: Buffer.from(frame.data.buffer) })
  })
  await page.goto('http://localhost/')
  const data = await page.evaluate(async () => {
    const canvas = document.querySelector('canvas')
    const ctx = canvas.getContext('2d')
    const views = []
    for (let i = 0; i < 16; i++) {
      const bytes = await (await fetch('/' + i)).arrayBuffer()
      const view = document.createElement('canvas')
      view.width = 960
      view.height = 720
      view.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(bytes), 960, 720), 0, 0)
      views.push(view)
    }
    const stream = canvas.captureStream(12)
    const recorder = new MediaRecorder(stream, {
      mimeType: 'video/mp4;codecs=avc1.42E01E',
      videoBitsPerSecond: 5000000,
    })
    const chunks = []
    const stopped = new Promise((resolve, reject) => {
      recorder.ondataavailable = (event) => chunks.push(event.data)
      recorder.onstop = resolve
      recorder.onerror = reject
    })
    recorder.start()
    for (const view of [null, ...views.slice(0, 8), null, ...views.slice(8), views[0]]) {
      for (let frame = 0; frame < 8; frame++) {
        // Keep the mat centered in a portrait capture with space above and below.
        ctx.fillStyle = '#ededed'
        ctx.fillRect(0, 0, canvas.width, canvas.height)
        if (view) ctx.drawImage(view, 0, 370, 720, 540)
        await new Promise((resolve) => setTimeout(resolve, 100))
      }
    }
    recorder.stop()
    await stopped
    stream.getTracks().forEach((track) => track.stop())
    const file = new Blob(chunks, { type: 'video/mp4' })
    const reader = new FileReader()
    return new Promise((resolve, reject) => {
      reader.onload = () => resolve(reader.result.split(',')[1])
      reader.onerror = reject
      reader.readAsDataURL(file)
    })
  })
  await page.close()
  await writeFile(clip, Buffer.from(data, 'base64'))
  console.log('Recorded', clip)
}

async function check(browser, id) {
  const page = await browser.newPage({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  })
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('request', (r) => {
    if (r.method() !== 'GET' || !['blob:', 'data:', url].some((p) => r.url().startsWith(p))) {
      errors.push(r.url())
    }
  })
  await page.addInitScript(() => {
    window.openClips = new Set()
    const { createObjectURL, revokeObjectURL } = URL
    URL.createObjectURL = (blob) => {
      const id = createObjectURL(blob)
      if (blob.type.startsWith('video/')) window.openClips.add(id)
      return id
    }
    URL.revokeObjectURL = (id) => {
      window.openClips.delete(id)
      revokeObjectURL(id)
    }
  })
  page.setDefaultTimeout(20000)
  await page.goto(url)
  const photos = page.locator('#strip button')
  const busy = page.locator('#busy')
  const live = await page.evaluate(() => !!(window.isSecureContext && navigator.mediaDevices?.getUserMedia))
  const choose = async (file) => {
    const opened = page.waitForEvent('filechooser')
    await page.locator(live ? '#alternate' : '#camera').click()
    const picker = await opened
    assert.equal(await picker.element().getAttribute('id'), 'orbit-video')
    assert.equal(await picker.element().getAttribute('capture'), live ? null : 'environment')
    await picker.setFiles(file)
  }
  try {
    await page.locator('#diagram>svg').waitFor({ state: 'attached' })
    await choose(clip)
    await page.waitForFunction(() => window.openClips.size === 1)
    await page.locator('#stop').click()
    await busy.waitFor({ state: 'hidden' })
    assert.equal(await page.evaluate(() => window.openClips.size), 0)
    await choose({ name: 'broken.mp4', mimeType: 'video/mp4', buffer: Buffer.from('invalid') })
    await page.locator('#error').waitFor()
    assert.equal(await page.evaluate(() => window.openClips.size), 0)

    await choose(clip)
    await busy.waitFor({ state: 'visible' })
    await busy.waitFor({ state: 'hidden', timeout: 60000 })
    assert.equal(await page.evaluate(() => window.openClips.size), 0)
    const count = await photos.count()
    assert.ok(count >= 12 && count <= 16, 'Expected 12–16 unique angles, got ' + count)
    await page.locator('#build').click()
    await page.locator('#finish').waitFor()
    const height = Number(await page.locator('#height').inputValue())
    assert.ok(Math.abs(height - 103) < 3, 'Unexpected model height ' + height)
    assert.deepEqual(errors, [])
    console.log(id, count, 'angles,', height, 'mm, cancel, decode failure and cleanup passed')
  } catch (error) {
    await page.screenshot({ path: out + '/' + id + '-clip-failure.png', fullPage: true })
    console.error(errors, await page.locator('#error').textContent())
    throw error
  }
}

await mkdir(out, { recursive: true })
for (const type of [webkit, chromium]) {
  const browser = await type.launch()
  try {
    if (type === webkit && !process.argv.includes('--reuse')) await record(browser)
    await check(browser, type.name())
  } finally {
    await browser.close()
  }
}
