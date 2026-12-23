// Run against a compiled server. Use --reuse to test the existing local MP4.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { chromium, webkit } from 'playwright'
import { diameter } from '../web/freehand.js'
import { dimensions } from '../web/scan.js'

const url = (process.env.SCANNER_URL || 'http://127.0.0.1:4178').replace(/\/$/, '')
const out = 'output/playwright'
if (!process.argv.includes('--reuse')) await import('./record-flower.js')

async function verifyDownload(page, axis, expected) {
  await page.selectOption('#dimension', axis)
  assert.equal(await page.isDisabled('#save'), true)
  await page.fill('#height', String(expected))
  const ready = page.waitForEvent('download')
  await page.click('#save')
  const file = await readFile(await (await ready).path())
  const n = file.readUInt32LE(80)
  assert.equal(file.length, 84 + 50 * n)
  assert.ok(n > 1000)
  const points = new Float32Array(n * 9)
  for (let t = 0; t < n; t++) {
    for (let k = 0; k < 9; k++) points[t * 9 + k] = file.readFloatLE(84 + 50 * t + 12 + 4 * k)
  }
  const [width, depth, height] = dimensions(points)
  assert.ok(Math.abs((axis === 'span' ? diameter(points) : height) - expected) < 0.001)
  assert.ok(width / depth > 0.85 && width / depth < 1.15)
  assert.ok(height / width > 0.38 && height / width < 0.66)
}

async function check(type, sample) {
  const id = type.name()
  const browser = await type.launch()
  const page = await browser.newPage({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  })
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('request', (r) => {
    if (r.method() !== 'GET' || ![url, 'blob:', 'data:'].some((prefix) => r.url().startsWith(prefix)))
      errors.push(r.url())
  })
  const shot = async (step) => {
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
    await page.screenshot({
      path: out + '/' + id + (sample ? '-sample-' : '-free-') + step + '.png',
      fullPage: true,
    })
  }
  const idle = () => page.locator('#busy').waitFor({ state: 'hidden', timeout: 180000 })
  const open = async (sel) => {
    const event = page.waitForEvent('filechooser')
    await page.click(sel)
    return await event
  }
  try {
    await page.goto(url + '/#free')
    await page.waitForSelector('#free-info')
    await shot('start')
    assert.equal(await page.locator('#mat-info').isVisible(), false)
    if (sample) await page.click('#example')
    else {
      const camera = await open('#camera')
      assert.equal(await camera.element().getAttribute('capture'), 'environment')
      await camera.setFiles(out + '/flower.mp4')
      await page.click('#stop')
      await idle()
      assert.equal(await page.locator('#strip button').count(), 0)
      const saved = await open('#from-video')
      assert.equal(await saved.element().getAttribute('capture'), null)
      await saved.setFiles(out + '/flower.mp4')
    }
    await idle()
    assert.equal(await page.locator('#strip button').count(), sample ? 36 : 48)
    if (!sample) {
      // Cancel midway through an added pass and verify that the previous
      // lap survives. The same fixture exercises pass deletion and reuse.
      const extra = await open('#from-video')
      await extra.setFiles(out + '/flower.mp4')
      await page.waitForFunction(() => parseInt(document.querySelector('#clip-status').textContent, 10) >= 3)
      await page.click('#stop')
      await idle()
      assert.equal(await page.locator('#strip button').count(), 48)
      const next = await open('#camera')
      await next.setFiles(out + '/flower.mp4')
      await idle()
      assert.deepEqual(await page.locator('#pass-list button').allTextContents(), [
        'Pass 1 · 48',
        'Pass 2 · 48',
      ])
      assert.equal(await page.locator('#strip button').count(), 96)
      assert.ok(await page.isVisible('#from-video'))
      assert.equal(await page.isVisible('#live-scan'), false)
      page.once('dialog', (d) => d.accept())
      await page.click('#drop-pass')
      assert.equal(await page.locator('#strip button').count(), 48)
      assert.equal(await page.isVisible('#pass-bar'), false)
    }
    await page.click('#pick-subject')
    await page.click('#photo')
    await idle()
    assert.equal(await page.textContent('#error'), '')
    assert.ok((await page.locator('#strip .invalid').count()) <= 2)
    await shot('review')
    await page.click('#edit')
    await page.click('#focus-mask')
    await page.click('#commit')
    if (!sample) {
      await page.click('#build')
      await page.waitForFunction(() =>
        document.getElementById('task').textContent.includes('Finding details'),
      )
      await page.click('#stop')
      await idle()
      assert.equal(await page.locator('#strip button').count(), 48)
    }
    await page.click('#build')
    await idle()
    assert.equal(await page.textContent('#error'), '')
    assert.equal(await page.isVisible('#finish'), true)
    assert.equal(await page.locator('#height').inputValue(), '')
    await verifyDownload(page, 'span', 94)
    await shot('result')
    await verifyDownload(page, 'height', 42.25)
    assert.deepEqual(errors, [])
    console.log(
      id,
      sample ? 'sample' : 'video',
      await page.textContent('#quality-note'),
      'Both STL scales verified.',
    )
  } catch (e) {
    console.error(id, errors, await page.textContent('#error'))
    await shot('failure')
    throw e
  } finally {
    await browser.close()
  }
}

for (const type of [webkit, chromium]) await check(type, false)
await check(chromium, true)
