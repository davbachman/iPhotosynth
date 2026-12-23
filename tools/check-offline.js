// Run against a production build on localhost or HTTPS. --quick skips the
// flower video. Pass --webkit or --chromium to run only one browser.
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { chromium, webkit } from 'playwright'

const base = new URL(process.env.SCANNER_URL || 'http://127.0.0.1:4178/')
base.hash = 'free'
const quick = process.argv.includes('--quick')
const clip = 'output/playwright/flower.mp4'
if (!quick && !existsSync(clip)) await import('./record-flower.js')

async function openScanner(context, href = base.href) {
  const page = await context.newPage()
  const response = await page.goto(href)
  assert.ok(response.ok(), 'Scanner returned HTTP ' + response.status())
  await page.waitForFunction(
    () =>
      navigator.serviceWorker?.controller && document.querySelector('#offline')?.dataset.state === 'ready',
    undefined,
    { timeout: 60000 },
  )
  await page.waitForSelector('#free-info')
  return page
}

async function build(page, count) {
  await page.locator('#busy').waitFor({ state: 'hidden', timeout: 90000 })
  assert.equal(await page.textContent('#error'), '')
  assert.equal(await page.locator('#strip button').count(), count)
  await page.click('#build')
  await page.locator('#busy').waitFor({ state: 'hidden', timeout: 180000 })
  assert.equal(await page.textContent('#error'), '')
  assert.ok(await page.isVisible('#finish'))
}

async function check(type) {
  const browser = await type.launch()
  try {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
    })
    const errors = []
    context.on('page', (page) => page.on('pageerror', (error) => errors.push(error.message)))
    // Do not visit any lazy code while connected. Installation must include
    // both reconstruction workers, the WASM and the optional sample chunk.
    const install = await openScanner(context)
    const start = await install.evaluate(async () => {
      const href = document.querySelector('link[rel="manifest"]').href
      const manifest = await (await fetch(href)).json()
      return new URL(manifest.start_url, href).href
    })
    await context.setOffline(true)
    for (const page of context.pages()) await page.close()
    const page = await openScanner(context, start)
    // HEAD bypasses the service worker's cache of application GETs. Check
    // that the new page really has no direct connection to the server.
    const reachable = await page.evaluate(() =>
      fetch(location.href, { method: 'HEAD', cache: 'no-store' }).then(
        () => true,
        () => false,
      ),
    )
    assert.equal(reachable, false, 'Network is still available after setOffline(true)')
    await page.click('#mat')
    await page.click('#example')
    await build(page, 16)
    assert.ok(Math.abs(Number(await page.inputValue('#height')) - 103) < 3)
    console.log(type.name(), 'offline launch and scan mat sample passed')

    if (!quick) {
      await page.click('#again')
      await page.click('#free')
      const opened = page.waitForEvent('filechooser')
      await page.click('#from-video')
      const picker = await opened
      assert.equal(await picker.element().getAttribute('id'), 'saved-video')
      await picker.setFiles(clip)
      await build(page, 48)
      assert.ok(await page.isDisabled('#save'))
      await page.fill('#height', '94')
      const ready = page.waitForEvent('download')
      await page.click('#save')
      const file = await readFile(await (await ready).path())
      const triangles = file.readUInt32LE(80)
      assert.ok(triangles > 1000)
      assert.equal(file.length, 84 + 50 * triangles)
      console.log(type.name(), 'offline Freehand video to STL passed,', triangles, 'triangles')
    }
    assert.deepEqual(errors, [])
  } finally {
    await browser.close()
  }
}

for (const type of [webkit, chromium]) {
  if (process.argv.includes(type === webkit ? '--chromium' : '--webkit')) continue
  await check(type)
}
