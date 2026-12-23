import { test } from 'node:test'
import assert from 'node:assert/strict'
import { detectMat, markers, matSVG } from '../web/mat.js'

// Render the printout by intersecting pinhole rays with the ground. No
// code from the pose solver is used to generate reference pixels.
function photo(azimuth, elevation, width = 720, height = 540, limit = 12, swap = false) {
  const a = (azimuth * Math.PI) / 180,
    e = (elevation * Math.PI) / 180
  const ca = Math.cos(a),
    sa = Math.sin(a),
    ce = Math.cos(e),
    se = Math.sin(e)
  const d = 310,
    f = 0.87 * Math.max(width, height)
  const data = new Uint8ClampedArray(width * height * 4)
  const grid = new Map(markers.slice(0, limit).map((m) => [m.x + 200 * m.y, m]))
  for (let v = 0; v < height; v++) {
    const t = (v + 0.5 - height / 2) / f
    const depth = (d * se) / (se + t * ce)
    for (let u = 0; u < width; u++) {
      const s = (u + 0.5 - width / 2) / f
      const x = depth * ((ca * t) / se - sa * s),
        y = depth * ((sa * t) / se + ca * s)
      const m = grid.get(50 * Math.floor(x / 50) + 25 + 200 * (50 * Math.floor(y / 50) + 25))
      let color = 230
      if (m && Math.abs(x - m.x) < m.size / 2 && Math.abs(y - m.y) < m.size / 2) {
        const i = Math.floor(3.5 + ((x - m.x) * 7) / m.size) - 1
        const j = Math.floor(3.5 - ((y - m.y) * 7) / m.size) - 1
        const bits = swap && m.id === 0 ? markers[10].bits : m.bits
        if (i < 0 || i >= 5 || j < 0 || j >= 5 || bits[5 * j + i] === '0') color = 20
      }
      const k = 4 * (u + width * v)
      data[k] = data[k + 1] = data[k + 2] = color
      data[k + 3] = 255
    }
  }
  const project = (x, y, z) => {
    const depth = d - ce * (ca * x + sa * y) - se * z
    return [
      (width - 1) / 2 + (f * (-sa * x + ca * y)) / depth,
      (height - 1) / 2 + (f * (se * (ca * x + sa * y) - ce * z)) / depth,
    ]
  }
  return { width, height, data, project }
}

test('print dimensions, marker spacing and rotational distance', () => {
  const svg = matSVG()
  assert.match(svg, /width="190mm" height="190mm"/)
  assert.equal((svg.match(/<g /g) || []).length, 12)
  const codes = []
  for (const marker of markers) {
    assert.equal(Math.max(Math.abs(marker.x), Math.abs(marker.y)) + marker.size / 2, 90)
    let code = [...marker.bits]
    for (let r = 0; r < 4; r++) {
      for (const other of codes) assert.ok(other.filter((bit, i) => bit !== code[i]).length >= 9)
      codes.push(code)
      code = code.map((_, i) => code[5 * (4 - (i % 5)) + Math.floor(i / 5)])
    }
  }
})

for (const [a, e, w, h] of [
  [-90, 23, 720, 540],
  [41, 39, 540, 720],
  [157, 64, 720, 540],
]) {
  test(`recover 3D projection at azimuth ${a}°, elevation ${e}°`, () => {
    const image = photo(a, e, w, h)
    const { P, markers, error, azimuth, elevation } = detectMat(image)
    assert.ok(markers >= 4)
    assert.ok(error < 1)
    assert.ok(Math.abs(azimuth - a) < 1)
    assert.ok(Math.abs(elevation - e) < 1)
    for (const [x, y, z] of [
      [0, 0, 0],
      [43, -9, 10],
      [10, 8, 75],
    ]) {
      const [u, v] = image.project(x, y, z)
      const depth = P[8] * x + P[9] * y + P[10] * z + P[11]
      assert.ok(depth > 0)
      assert.ok(Math.abs((P[0] * x + P[1] * y + P[2] * z + P[3]) / depth - u) < 2)
      assert.ok(Math.abs((P[4] * x + P[5] * y + P[6] * z + P[7]) / depth - v) < 2)
    }
  })
}

test('partially visible mat with one misidentified tag', () => {
  const image = photo(-42, 40, 720, 540, 8, true)
  const pose = detectMat(image)
  assert.ok(pose.markers <= 7)
  assert.ok(Math.abs(pose.azimuth + 42) < 1)
  assert.ok(pose.error < 1)
})

test('portrait photo with soft edges and sensor noise', () => {
  const image = photo(35, 32, 540, 960)
  const { data, width } = image
  const src = data.slice()
  let seed = 9817
  for (let i = 0; i < data.length; i += 4) {
    let sum = 0
    for (let y = -2; y <= 2; y++) {
      for (let x = -2; x <= 2; x++) sum += src[i + 4 * (x + y * width)] ?? 230
    }
    seed = (seed * 16807) % 2147483647
    const value = (sum / 25) * 0.75 + 20 + (seed / 2147483647 - 0.5) * 20
    data[i] = data[i + 1] = data[i + 2] = value
  }
  const pose = detectMat(image)
  assert.ok(Math.abs(pose.azimuth - 35) < 1)
  assert.ok(Math.abs(pose.elevation - 32) < 1)
  assert.ok(pose.error < 1)
})

test('insufficient visible markers', () => {
  assert.throws(() => detectMat(photo(0, 40, 720, 540, 2)), /three full markers/)
})
