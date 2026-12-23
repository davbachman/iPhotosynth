// Run against the built scanner on localhost or HTTPS. Only the input
// photos are synthetic. Import, feature matching, carving and STL run in the UI.
import assert from 'node:assert/strict'
import { mkdir, readFile } from 'node:fs/promises'
import { chromium, webkit } from 'playwright'
import { diameter } from '../web/freehand.js'

const url = new URL(process.env.SCANNER_URL || 'http://127.0.0.1:4178/')
url.hash = 'free'
const out = 'output/playwright'
await mkdir(out, { recursive: true })
const source = await readFile('web/flower-example.js', 'utf8')
const lap = 36
const lost = [5, 17, 29]
const unrelated = 8

async function fixture(page) {
  const data = await page.evaluate(
    async ({ source, lap, lost, unrelated }) => {
      const src = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }))
      const { flowerPhoto } = await import(src)
      URL.revokeObjectURL(src)
      const frame = document.createElement('canvas')
      frame.width = frame.height = 512
      const ctx = frame.getContext('2d')
      const garden = document.createElement('canvas')
      garden.width = garden.height = 640
      const render = garden.getContext('2d')
      return Array.from({ length: lap + unrelated }, (_, i) => {
        ctx.fillStyle = '#eee'
        ctx.fillRect(0, 0, 512, 512)
        if (i >= lap) {
          // This pass has clear outlines, but no visual overlap with the flower.
          ctx.fillStyle = '#244bc5'
          ctx.fillRect(140 + (i - lap) * 4, 150, 232 - (i - lap) * 8, 212)
        } else if (!lost.includes(i)) {
          // Vary pitch, framing and roll. Leave a few completely obscured
          // shots scattered throughout the lap to check original indices.
          const { data, width, height } = flowerPhoto(i, lap, undefined, 24 + 2 * Math.sin(i))
          render.putImageData(new ImageData(data, width, height), 0, 0)
          ctx.save()
          ctx.translate(256 + 8 * Math.sin(2 * i), 256 + 9 * Math.cos(3 * i))
          ctx.rotate(0.045 * Math.sin(i))
          ctx.drawImage(garden, -280, -280, 560, 560)
          ctx.restore()
        }
        return frame.toDataURL('image/jpeg', 0.93).split(',')[1]
      })
    },
    { source, lap, lost, unrelated },
  )
  return data.map((jpeg, i) => ({
    name: 'photo-' + String(i).padStart(2, '0') + '.jpg',
    mimeType: 'image/jpeg',
    buffer: Buffer.from(jpeg, 'base64'),
  }))
}

async function check(type) {
  const id = type.name()
  const browser = await type.launch()
  const page = await browser.newPage({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  })
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  const idle = () => page.locator('#busy').waitFor({ state: 'hidden', timeout: 240000 })
  const shot = (name) =>
    page.screenshot({ path: out + '/' + id + '-subset-' + name + '.png', fullPage: true, scale: 'css' })
  const thumbs = () => page.locator('#strip img').evaluateAll((images) => images.map((img) => img.src))
  try {
    await page.goto(url.href)
    await page.waitForSelector('#free-info')
    const photos = await fixture(page)
    for (const files of [photos.slice(0, lap), photos.slice(lap)]) {
      await page.locator('#files').setInputFiles(files)
      await idle()
      assert.equal(await page.textContent('#error'), '')
    }
    const originals = await thumbs()
    assert.equal(originals.length, lap + unrelated)
    assert.equal(await page.locator('#strip .invalid').count(), lost.length)
    await page.tap('#build')
    await page.waitForSelector('#busy', { timeout: 3000 })
    await idle()
    assert.equal(await page.textContent('#error'), '')
    assert.ok(await page.isVisible('#finish'))
    const note = await page.textContent('#quality-note')
    assert.match(note, /Pass 2/i)
    await page.fill('#height', '94')
    const pending = page.waitForEvent('download')
    await page.tap('#save')
    const stl = await readFile(await (await pending).path())
    const faces = stl.readUInt32LE(80)
    assert.ok(faces > 1000)
    assert.equal(stl.length, 84 + 50 * faces)
    const vertices = new Float32Array(9 * faces)
    for (let i = 0; i < vertices.length; i++)
      vertices[i] = stl.readFloatLE(96 + 50 * Math.floor(i / 9) + 4 * (i % 9))
    assert.ok(Math.abs(diameter(vertices) - 94) < 0.001)
    await shot('result')

    const unusedLabel = await page.innerText('#unused')
    await page.tap('#unused')
    await page.waitForSelector('#review')
    const retained = await thumbs()
    assert.equal(retained.length, originals.length)
    assert.ok(
      originals.every((url, i) => url === retained[i]),
      'All photos should remain in their original order',
    )
    const status = await page
      .locator('#strip button')
      .evaluateAll((buttons) => buttons.map((b) => b.dataset.status))
    for (const i of lost) assert.equal(status[i], 'unused')
    assert.ok(status.slice(lap).every((state) => state === 'unused'))
    assert.ok(status.every((state) => ['used', 'aligned', 'unused'].includes(state)))
    const used = status.filter((state) => state === 'used').length
    const unused = status.filter((state) => state === 'unused').length
    assert.ok(used >= 12)
    assert.match(unusedLabel, new RegExp('\\b' + unused + '\\b'))
    assert.match(note, new RegExp('\\b' + used + ' angles'))
    const selected = page.locator('#strip button[aria-pressed="true"]')
    const first = await selected.innerText()
    assert.match(first, /unused/i)
    assert.match(await page.innerText('#hint'), /unused/i)
    await page.tap('#next-unused')
    await page.waitForFunction(
      (first) => document.querySelector('#strip button[aria-pressed=true]').innerText !== first,
      first,
    )
    assert.equal(await selected.getAttribute('data-status'), 'unused')
    assert.notEqual(await selected.innerText(), first)
    await shot('review')
    await page.tap('#return-model')
    await page.waitForSelector('#finish')
    assert.equal(await page.inputValue('#height'), '94')
    assert.ok(await page.isEnabled('#save'))
    await page.tap('#back')
    await page.tap('#remove')
    await page.locator('#return-model').waitFor({ state: 'hidden' })
    assert.equal(await page.locator('#strip button').count(), originals.length - 1)
    assert.equal(await page.locator('#strip button[data-status]').count(), 0)
    assert.equal(await page.isVisible('#next-unused'), false)
    assert.equal(await page.isVisible('#return-model'), false)
    assert.deepEqual(errors, [])
    console.log(id, note, unusedLabel, faces, 'faces, 94 mm, originals preserved')
  } catch (error) {
    console.error(id, errors, await page.locator('#error,#task,#quality-note').allTextContents())
    await shot('failure')
    throw error
  } finally {
    await browser.close()
  }
}

if (!process.argv.includes('--webkit')) await check(chromium)
if (!process.argv.includes('--chromium')) await check(webkit)
