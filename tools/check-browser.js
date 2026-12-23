// Run against a compiled local server, e.g. npm start in another terminal.
import assert from 'node:assert/strict'
import { mkdir, readFile } from 'node:fs/promises'
import { chromium, webkit } from 'playwright'

const out = 'output/playwright'
await mkdir(out, { recursive: true })
const url = process.env.SCANNER_URL || 'http://127.0.0.1:4178'
const sizes = { chromium: { width: 1366, height: 854 }, webkit: { width: 390, height: 844 } }
async function check(browserType) {
  const id = browserType.name()
  const mobile = id === 'webkit'
  const browser = await browserType.launch()
  const page = await browser.newPage({ viewport: sizes[id], isMobile: mobile, hasTouch: mobile })
  page.setDefaultTimeout(12000)
  const errors = []
  page.on('pageerror', (err) => errors.push(err.message))
  page.on('console', (msg) => {
    if (['error', 'warning'].includes(msg.type())) console.log(id, msg.text().slice(0, 200))
  })
  page.on('request', (r) => {
    if (r.method() !== 'GET' || !['blob:', 'data:', url].some((p) => r.url().startsWith(p)))
      errors.push(r.url())
  })
  const shot = async (name) => {
    await page.screenshot({ path: out + '/' + id + '-' + name + '.png', fullPage: true, scale: 'css' })
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
  }
  const click = async (selector) => page.locator(selector).click()
  try {
    await page.goto(url)
    await page.waitForSelector('#diagram>svg', { state: 'attached' })
    await page.evaluate(() => document.fonts.ready)
    // A regular tab should go straight to the scanner without installing
    // a worker or fetching assets for an offline copy.
    const startup = await page.evaluate(async () => ({
      install: !!document.querySelector(
        'link[rel="manifest"],meta[name="apple-mobile-web-app-capable"],#offline',
      ),
      worker: !!(await navigator.serviceWorker?.getRegistration()),
      caches: (await window.caches?.keys())?.filter((key) => key.startsWith('iphotosynth:')) ?? [],
      preloaded: performance
        .getEntriesByType('resource')
        .filter((entry) => /\/(sw\.js|[^/]+\.wasm|scan-mat\.pdf)$/.test(entry.name))
        .map((entry) => entry.name),
    }))
    assert.deepEqual(startup, { install: false, worker: false, caches: [], preloaded: [] })
    await shot('home')
    if (await page.locator('#phone').isVisible()) {
      await click('#phone')
      await page.locator('#qr').evaluate((img) => img.decode())
      await shot('phone')
      await click('#close-connect')
    }
    await click('#guide')
    await click('#dismiss')
    if (await page.locator('#model').isVisible()) {
      for (const b of ['#wire', '#zoom-in', '#solid', '#reset', '#expand', '#expand']) await click(b)
    }
    await click('#example')
    await page.waitForSelector('#edit:enabled')
    await shot('review')
    assert.equal(await page.locator('#strip button').count(), 16)
    await click('#edit')
    await click('#focus-mask')
    await click('#erase')
    await page.locator('#paint').click()
    await click('#undo')
    await click('#commit')
    await click('#build')
    await page.waitForSelector('#finish')
    await shot('stl')
    const height = page.locator('#height')
    assert.ok(Math.abs(Number(await height.inputValue()) - 103) < 3)
    await height.fill('65.5')
    const download = page.waitForEvent('download')
    await click('#save')
    const data = await readFile(await (await download).path())
    assert.equal(data.length, data.readUInt32LE(80) * 50 + 84)
    let min = Infinity,
      max = -Infinity
    for (let i = 84; i < data.length; i += 50) {
      for (let j = 20; j <= 44; j += 12) {
        const z = data.readFloatLE(i + j)
        min = Math.min(min, z)
        max = Math.max(max, z)
      }
    }
    assert.equal(min, 0)
    assert.equal(max, 65.5)
    console.log(id, data.readUInt32LE(80), 'triangles,', max, 'mm')
    await click('#again')
    await click('#turn')
    await page.selectOption('#steps', '8')
    await click('#example')
    await page.waitForSelector('#build:enabled')
    assert.equal(await page.locator('#strip button').count(), 8)
    await click('#build')
    await page.waitForSelector('#finish')
    assert.equal(await page.locator('#save').isDisabled(), true)
    await height.fill('72')
    assert.equal(await page.locator('#save').isEnabled(), true)
    await click('#back')
    await click('#clear')
    assert.equal(await page.locator('#camera').isVisible(), true)
    await click('#mat')

    // Import the JPEGs from a previous session through the actual file input.
    // This round-trip also forces the detector to work on compressed photos.
    await click('#example')
    await page.waitForSelector('#build:enabled')
    await click('#toggle-mask')
    const jpegs = []
    for (const button of await page.locator('#strip button').all()) {
      await button.click()
      await page.waitForSelector('#edit:enabled')
      const jpg = await page.locator('#photo').evaluate((canvas) => {
        return canvas.toDataURL('image/jpeg', 0.85).split(',')[1]
      })
      jpegs.push({
        name: 'view-' + jpegs.length + '.jpg',
        mimeType: 'image/jpeg',
        buffer: Buffer.from(jpg, 'base64'),
      })
    }
    await click('#clear')
    const chooser = page.waitForEvent('filechooser')
    await click('#import')
    await (await chooser).setFiles(jpegs)
    await page.waitForSelector('#build:enabled')
    assert.equal(await page.locator('#strip button').count(), 16)
    await page.selectOption('#quality', '168')
    await click('#build')
    await page.waitForSelector('#finish')
    assert.ok(Math.abs(Number(await height.inputValue()) - 103) < 3)
    page.once('dialog', (d) => d.accept())
    await click('#again')
    console.log(id, 'JPEG import and fine reconstruction passed')

    if (!(await page.evaluate(() => window.isSecureContext))) {
      const picker = page.waitForEvent('filechooser')
      await click('#alternate')
      const native = await picker
      assert.equal(await native.element().getAttribute('capture'), 'environment')
      await native.setFiles([jpegs[0]])
      await page.waitForSelector('#edit:enabled')
      assert.equal(await page.locator('#strip button').count(), 1)
      console.log(id, 'Wi-Fi manual photo input passed')
    } else {
      // Control the live camera with a canvas. Change the view only when
      // the app has saved it, to allow for device and decoder speed.
      await page.evaluate(
        async (files) => {
          const frames = await Promise.all(
            files.map(async (jpg) => {
              const image = new Image()
              image.src = 'data:image/jpeg;base64,' + jpg
              await image.decode()
              return image
            }),
          )
          const canvas = document.createElement('canvas')
          canvas.width = frames[0].width
          canvas.height = frames[0].height
          const ctx = canvas.getContext('2d')
          window.frame = -1
          window.testTimer = setInterval(() => {
            if (window.frame < 0) ctx.clearRect(0, 0, canvas.width, canvas.height)
            else ctx.drawImage(frames[window.frame], 0, 0)
          }, 80)
          const getUserMedia = async () => {
            window.testStream = canvas.captureStream(12)
            return window.testStream
          }
          Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia } })
        },
        jpegs.map((j) => j.buffer.toString('base64')),
      )
      const frame = (i) =>
        page.evaluate((n) => {
          window.frame = n
        }, i)
      const waitForCount = (n) =>
        page.waitForFunction(
          (n) => document.querySelector('#shot-label').textContent.startsWith(n + ' view'),
          n,
        )
      await click('#camera')
      await page.waitForFunction(() =>
        document.querySelector('#camera-hint').textContent.includes('markers in the photo'),
      )
      await waitForCount(0)
      await frame(0)
      await waitForCount(1)
      await page.waitForFunction(() =>
        document.querySelector('#camera-hint').textContent.includes('Angle covered'),
      )
      await shot('auto')
      await click('#pause-camera')
      await frame(1)
      await page.waitForTimeout(450)
      await waitForCount(1)
      await click('#shutter')
      await waitForCount(2)
      await click('#done-camera')
      await page.waitForSelector('#edit:enabled')
      assert.equal(await page.locator('#strip button').count(), 2)
      assert.ok(await page.evaluate(() => !window.testStream.active))
      assert.ok(await page.locator('#build').isDisabled())
      await click('#camera')
      await page.waitForFunction(() =>
        document.querySelector('#camera-hint').textContent.includes('Angle covered'),
      )
      await click('#pause-camera')
      await click('#pause-camera')
      for (let i = 2; i < 16; i++) {
        await frame(i)
        if (i < 15) await waitForCount(i + 1)
      }
      await page.locator('#live').waitFor({ state: 'hidden' })
      assert.equal(await page.locator('#strip button').count(), 16)
      assert.ok(
        await page.evaluate(() => {
          clearInterval(window.testTimer)
          return !window.testStream.active
        }),
      )
      await click('#build')
      await page.waitForSelector('#finish')
      assert.ok(Math.abs(Number(await height.inputValue()) - 103) < 3)
      console.log(
        id,
        'live auto capture, duplicates, pause, manual shutter, resume, stop and reconstruction passed',
      )
    }
    assert.deepEqual(errors, [])
  } catch (e) {
    await shot('failure')
    console.error(errors)
    throw e
  } finally {
    await browser.close()
  }
}
await check(chromium)
await check(webkit)
