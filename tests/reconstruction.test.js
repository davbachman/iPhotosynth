import assert from 'node:assert/strict'
import test from 'node:test'
import { fitLive, fitTracked, usageReport, conflictingOutlines } from '../web/reconstruction.js'
import { carve } from '../web/hull.js'
import { dimensions } from '../web/scan.js'

function photo(i, count = 16) {
  const width = 100,
    height = 100,
    mask = new Uint8Array(width * height)
  for (let y = 20; y < 80; y++) mask.fill(1, width * y + 20, width * y + 80)
  return { width, height, mask, live: true, pass: 0, elevation: 0, azimuth: (360 * i) / count }
}

test('photo review distinguishes alignment-only, excluded and shape photos in the original order', () => {
  const views = Array.from({ length: 12 }, (_, i) => photo(i))
  const images = views.map((_, i) => ({ registered: i !== 11 }))
  views[9].mask.fill(0)
  views[10].pass = views[11].pass = 2
  const ids = [6, 7, 1, 5, 4, 8, 2, 3]
  const report = usageReport(
    views,
    { usableIndices: [0, ...ids], chosen: ids.map((i) => ({ i })), gap: 132 },
    { images },
  )
  assert.deepEqual(report.unused, [9, 10, 11])
  assert.equal(report.used, 8)
  assert.equal(report.aligned, 1)
  assert.equal(report.photos[0].status, 'aligned')
  for (const i of ids) assert.equal(report.photos[i].status, 'used')
  assert.match(report.photos[9].note, /No outline/)
  assert.match(report.photos[10].note, /line up/)
  assert.match(report.photos[11].note, /match/)
  assert.match(report.summary, /132°/)
  assert.match(report.summary, /Below/)
  assert.doesNotMatch(report.summary, /across 2/)
})

test('a hollow, inconsistent outline can be skipped even if its center and extent match', () => {
  const photos = Array.from({ length: 16 }, (_, i) => photo(i))
  const camera = { width: 100, height: 100, cx: 50, cy: 50, focal: 100 }
  const images = photos.map(({ azimuth }) => {
    const a = (azimuth * Math.PI) / 180,
      c = Math.cos(a),
      s = Math.sin(a)
    return { registered: true, R: [c, s, 0, 0, 0, -1, -s, c, 0], t: [0, 0, 5] }
  })
  const alignment = { camera, images, points: [] }
  const initial = fitTracked(photos, alignment)
  assert.equal(initial.chosen.length, 16)
  const original = photos[4].mask.slice()
  for (let y = 22; y < 78; y++) photos[4].mask.fill(0, 100 * y + 22, 100 * y + 78)
  assert.deepEqual([...conflictingOutlines(photos, initial.poses)], [4])
  const fit = fitTracked(photos, alignment)
  assert.deepEqual(usageReport(photos, fit, alignment).unused, [4])
  assert.ok(images[4].registered)
  photos[4].mask = original
  assert.equal(fitTracked(photos, alignment).chosen.length, 16)
})

test('orientation fallback can build a partial live lap while omitting a whole unusable height', () => {
  const views = Array.from({ length: 10 }, (_, i) => photo(i))
  views.push({ ...photo(1), pass: 1, mask: new Uint8Array(10000) })
  const fit = fitLive(views)
  assert.ok(fit.estimated)
  assert.equal(fit.chosen.length, 10)
  assert.deepEqual(usageReport(views, fit).unused, [10])
  const mesh = carve(
    fit.chosen.map(({ i, P }) => ({ ...views[i], P })),
    { radius: 55, height: 110, resolution: 32 },
  )
  assert.ok(dimensions(mesh.positions).every((d) => d > 20))
  assert.match(usageReport(views, fit).summary, /Approximate/)
  assert.equal(fitLive(views.slice(0, 8)), null)
  views[0].live = false
  assert.equal(fitLive(views), null)
})
