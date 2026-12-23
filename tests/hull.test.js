import assert from 'node:assert/strict'
import test from 'node:test'
import { carve, toSTL } from '../web/hull.js'

const options = { radius: 40, height: 80, resolution: 48 }

function makeView(P, inside) {
  const width = 240,
    height = 240
  const mask = new Uint8Array(width * height)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (inside(x - 119.5, y - 119.5)) mask[y * width + x] = 255
    }
  }
  return { width, height, mask, P }
}

function side(angle, inside) {
  return makeView([3 * Math.cos(angle), 3 * Math.sin(angle), 0, 119.5, 0, 0, -3, 239.5, 0, 0, 0, 1], (x, y) =>
    inside(x / 3, 40 - y / 3),
  )
}

function bounds({ positions: p }) {
  const min = [Infinity, Infinity, Infinity],
    max = [-Infinity, -Infinity, -Infinity]
  for (let i = 0; i < p.length; i++) {
    min[i % 3] = Math.min(min[i % 3], p[i])
    max[i % 3] = Math.max(max[i % 3], p[i])
  }
  return { min, max }
}

// Validate each triangle, and that every directed edge has exactly one
// opposite directed edge. Positive signed volume checks outward orientation.
function checkMesh({ positions: p, indices }) {
  const edges = new Set()
  let volume = 0
  const n = p.length / 3
  for (let i = 0; i < indices.length; i += 3) {
    for (let j = 0; j < 3; j++) {
      const a = indices[i + j],
        b = indices[i + ((j + 1) % 3)]
      assert.ok(!edges.has(a * n + b))
      edges.add(a * n + b)
    }
    const a = indices[i] * 3,
      b = indices[i + 1] * 3,
      c = indices[i + 2] * 3
    const ux = p[b] - p[a],
      uy = p[b + 1] - p[a + 1],
      uz = p[b + 2] - p[a + 2]
    const vx = p[c] - p[a],
      vy = p[c + 1] - p[a + 1],
      vz = p[c + 2] - p[a + 2]
    const nx = uy * vz - uz * vy,
      ny = uz * vx - ux * vz,
      nz = ux * vy - uy * vx
    assert.ok(Math.hypot(nx, ny, nz) > 0)
    volume += (nx * p[a] + ny * p[a + 1] + nz * p[a + 2]) / 6
  }
  for (const edge of edges) assert.ok(edges.has((edge % n) * n + Math.floor(edge / n)))
  assert.ok(volume > 0)
  return volume
}

test('flat, closed box at metric scale with debris removed and one missed view', () => {
  const views = [0, Math.PI / 2].flatMap((a, i) => {
    const view = side(a, (x, z) => (Math.abs(x) < (i ? 12 : 21) && z < 48) || (x > 32 && z < 8))
    return [view, view]
  })
  views.push(side(0, () => false))
  let progress = 0
  const mesh = carve(views, { ...options, tolerance: 1 }, (done, total) => {
    assert.ok(done / total > progress)
    progress = done / total
  })
  assert.equal(progress, 1)
  const volume = checkMesh(mesh)
  assert.ok(Math.abs(volume / (42 * 24 * 48) - 1) < 0.025)
  const { min, max } = bounds(mesh)
  assert.equal(min[2], 0)
  for (let j = 0; j < 3; j++) assert.ok(Math.abs(max[j] - min[j] - [42, 24, 48][j]) < 0.5)
  const p = mesh.positions
  let flat = 0
  for (let i = 2; i < p.length; i += 3) if (p[i] === 0) flat++
  assert.ok(flat > 100)
  assert.throws(() => carve(views, options), /overlap/)
})

test('perspective views reconstruct a sphere and export scaled binary STL', () => {
  const r = 24,
    D = 180,
    f = 540
  const views = Array.from({ length: 12 }, (_, i) => {
    const a = (i * Math.PI) / 12,
      c = Math.cos(a),
      s = Math.sin(a)
    // Cameras centered on the equator, optical axes through (0,0,40).
    const u = [-s * f, c * f, 0, 0],
      v = [0, 0, -f, 40 * f],
      t = [-c, -s, 0, D]
    const center = (row) => row.map((x, j) => x + 119.5 * t[j])
    const P = [...center(u), ...center(v), ...t]
    return makeView(P, (x, y) => x * x + y * y <= (f * r) ** 2 / (D * D - r * r))
  })
  const mesh = carve(views, options)
  const volume = checkMesh(mesh)
  assert.ok(Math.abs(volume / ((4 * Math.PI * r ** 3) / 3) - 1) < 0.02)
  const { min, max } = bounds(mesh)
  assert.equal(min[2], 0)
  assert.ok(Math.abs(max[2] - 2 * r) < 0.5)
  const data = new DataView(toSTL(mesh.positions, mesh.indices, 2))
  const count = mesh.indices.length / 3
  assert.equal(data.getUint32(80, true), count)
  assert.equal(data.byteLength, 84 + 50 * count)
  let contact = 0
  for (let k = 0; k < count; k++) {
    const offset = 84 + 50 * k
    const f32 = (i) => data.getFloat32(offset + 4 * i, true)
    assert.ok(Math.abs(Math.hypot(f32(0), f32(1), f32(2)) - 1) < 1e-6)
    if (f32(5) === 0 && f32(8) === 0 && f32(11) === 0) {
      assert.equal(f32(2), -1)
      contact++
    }
    for (let j = 0; j < 9; j++) {
      const v = mesh.indices[3 * k + Math.floor(j / 3)]
      assert.equal(f32(3 + j), 2 * mesh.positions[3 * v + (j % 3)])
    }
  }
  assert.ok(contact > 0)
})

test('an open hole remains through a single connected printable ring', () => {
  const top = makeView(
    [3, 0, 0, 119.5, 0, -3, 0, 119.5, 0, 0, 0, 1],
    (x, y) => Math.abs(Math.hypot(x, y) / 3 - 18) < 8,
  )
  const front = side(0, (x, z) => z < 24)
  const mesh = carve([top, front], options)
  const volume = checkMesh(mesh)
  assert.ok(Math.abs(volume / (Math.PI * (26 ** 2 - 10 ** 2) * 24) - 1) < 0.04)
  // For a torus V - E + F = 0, with three half-edges per triangular face.
  assert.equal(mesh.positions.length / 3 - mesh.indices.length / 6, 0)
})

test('adaptive volume preserves a 20 mm sphere, its offset and one missed view', () => {
  const views = Array.from({ length: 12 }, (_, i) => {
    // A 20 mm sphere centered at (5, -3, 10) with 180 mm camera distance.
    const a = (i * Math.PI) / 6,
      c = Math.cos(a),
      s = Math.sin(a),
      f = 540
    const t = [-c, -s, 0, 180 + 5 * c - 3 * s]
    const center = (row) => row.map((v, j) => v + 119.5 * t[j])
    const u = center([-s * f, c * f, 0, (5 * s + 3 * c) * f])
    const v = center([0, 0, -f, 10 * f])
    return makeView([...u, ...v, ...t], (x, y) => x * x + y * y <= (f * 10) ** 2 / (180 ** 2 - 10 ** 2))
  })
  views.push(side(0, () => false))
  const scan = { radius: 55, height: 110, resolution: 64, tolerance: 1 }
  const regular = carve(views, scan)
  const mesh = carve(views, { ...scan, adaptive: true })
  assert.ok(mesh.indices.length > 4 * regular.indices.length)
  assert.ok(mesh.indices.length < 8 * regular.indices.length)
  const { min, max } = bounds(mesh)
  for (let i = 0; i < 3; i++) {
    assert.ok(Math.abs(min[i] - [-5, -13, 0][i]) < 0.5)
    assert.ok(Math.abs(max[i] - [15, 7, 20][i]) < 0.5)
  }
  assert.ok(Math.abs(checkMesh(mesh) / ((4 * Math.PI * 1000) / 3) - 1) < 0.035)
})

test('adaptive fitting allows off-center silhouettes and leaves a large scan unchanged', () => {
  const scan = { radius: 55, height: 110, resolution: 64 }
  const offCenter = [
    side(0, (x, z) => x > 11 && x < 31 && z < 25),
    side(Math.PI / 2, (y, z) => Math.abs(y) < 10 && z < 25),
  ]
  const { min, max } = bounds(carve(offCenter, { ...scan, adaptive: true }))
  assert.ok(Math.abs(min[0] - 11) < 0.5)
  assert.ok(Math.abs(max[0] - 31) < 0.5)
  const large = [0, Math.PI / 2].map((a) => side(a, (x, z) => Math.abs(x) < 25 && z < 79))
  assert.deepEqual(carve(large, { ...scan, adaptive: true }), carve(large, scan))
})
