// Run node tools/icons.js after updating the vector logo.
import { readFile, writeFile } from 'node:fs/promises'
import { chromium } from 'playwright'

const logo = await readFile('public/logo.svg', 'utf8')
const browser = await chromium.launch()
try {
  const page = await browser.newPage()
  for (const size of [180, 192, 512]) {
    const png = await page.evaluate(
      async ({ logo, size }) => {
        const canvas = document.createElement('canvas')
        canvas.width = canvas.height = size
        const ctx = canvas.getContext('2d', { alpha: false })
        ctx.fillStyle = '#fffdfa'
        ctx.fillRect(0, 0, size, size)
        // Leave room for the corners applied by the Home Screen.
        const margin = Math.round(size * 0.11)
        const side = size - 2 * margin
        const image = new Image()
        const svg = logo.replace('<svg ', `<svg width="${side}" height="${side}" `)
        image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg)
        await image.decode()
        ctx.drawImage(image, margin, margin)
        return canvas.toDataURL('image/png').split(',')[1]
      },
      { logo, size },
    )
    await writeFile(`public/icon-${size}.png`, Buffer.from(png, 'base64'))
  }
} finally {
  await browser.close()
}
