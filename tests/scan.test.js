import assert from 'node:assert/strict'
import test from 'node:test'
import { examplePhoto } from '../web/example.js'
import { analyze, dimensions, largestGap } from '../web/scan.js'
import { carve, toSTL } from '../web/hull.js'

test('coverage includes the wraparound gap and ignores repeated angles', () => {
  const gapOf = (...angles) => largestGap(angles.map((azimuth) => ({ azimuth }))).gap
  assert.equal(gapOf(-45, -45), 360)
  assert.equal(gapOf(0, 90, 180, -90), 90)
  assert.equal(gapOf(178, -178), 356)
  assert.equal(gapOf(10, 20, 120), 250)
})

for (const mode of ['mat', 'turn']) {
  test(mode + ' example passes through detection, masking, reconstruction and STL export', () => {
    const n = 16
    const views = Array.from({ length: n }, (_, i) => analyze(examplePhoto(i, n, mode === 'mat'), mode, i, n))
    assert.ok(largestGap(views).gap < 24)
    const mesh = carve(views, {
      radius: 55,
      height: 110,
      resolution: 112,
      tolerance: 1,
      adaptive: mode === 'mat',
    })
    const extent = dimensions(mesh.positions)
    for (const [i, expected] of [52, 76, 103].entries()) assert.ok(Math.abs(extent[i] - expected) < 3)
    const data = new DataView(toSTL(mesh.positions, mesh.indices, 65.5 / extent[2]))
    assert.equal(data.getUint32(80, true), mesh.indices.length / 3)
    let maxZ = 0
    for (let i = 84; i < data.byteLength; i += 50) {
      for (let j = 0; j < 48; j += 4) assert.ok(Number.isFinite(data.getFloat32(i + j, true)))
      for (let j = 20; j <= 44; j += 12) maxZ = Math.max(maxZ, data.getFloat32(i + j, true))
    }
    assert.equal(maxZ, 65.5)
  })
}
