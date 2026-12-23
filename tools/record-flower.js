// Run node tools/record-flower.js with Playwright WebKit installed.
// The page and garden are local fixtures. No camera or running server is needed.
import { mkdir, writeFile } from 'node:fs/promises'
import { webkit } from 'playwright'

const out = 'output/playwright'
const browser = await webkit.launch()
try {
  const page = await browser.newPage()
  await page.route('http://localhost/**', (route) =>
    route.request().url().endsWith('/flower-example.js')
      ? route.fulfill({ path: 'web/flower-example.js', contentType: 'text/javascript' })
      : route.fulfill({ contentType: 'text/html', body: '<canvas width="512" height="608"></canvas>' }),
  )
  await page.goto('http://localhost/')
  const data = await page.evaluate(async () => {
    const { flowerPhoto } = await import('/flower-example.js')
    const canvas = document.querySelector('canvas')
    const ctx = canvas.getContext('2d')
    const { PI, sin, cos, round } = Math
    const steps = 48
    // Render before starting the recorder so slower CPUs keep the same pace.
    const views = Array.from({ length: steps }, (_, i) => {
      const t = (2 * PI * i) / steps
      const angle = t + 0.13 * sin(2 * t) + 0.04 * sin(3 * t)
      const { data, width, height } = flowerPhoto(angle, 2 * PI)
      // Drift a little in both directions while keeping every petal in frame.
      const x = (canvas.width - width) / 2 - round(10 * sin(3 * t) + 3 * cos(7 * t))
      const y = (canvas.height - height) / 2 - round(9 * sin(4 * t) + 3 * cos(5 * t))
      return { image: new ImageData(data, width, height), x, y }
    })
    const stream = canvas.captureStream(15)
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
    // Hold each view for 1/3 s so a 4 Hz sampler also encounters duplicates.
    const start = performance.now()
    for (let frame = 0; frame < steps * 5; frame++) {
      const { image, x, y } = views[Math.floor(frame / 5)]
      ctx.putImageData(image, x, y)
      const deadline = start + ((frame + 1) * 1000) / 15
      await new Promise((resolve) => setTimeout(resolve, deadline - performance.now()))
    }
    recorder.stop()
    await stopped
    stream.getTracks().forEach((track) => track.stop())
    const reader = new FileReader()
    return new Promise((resolve, reject) => {
      reader.onload = () => resolve(reader.result.split(',')[1])
      reader.onerror = reject
      reader.readAsDataURL(new Blob(chunks, { type: 'video/mp4' }))
    })
  })
  await mkdir(out, { recursive: true })
  await writeFile(out + '/flower.mp4', Buffer.from(data, 'base64'))
  console.log('Recorded', out + '/flower.mp4')
} finally {
  await browser.close()
}
