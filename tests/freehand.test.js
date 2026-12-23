import assert from 'node:assert/strict'
import test from 'node:test'
import { Vector3, Quaternion } from 'three'
import { diameter, locate, retry } from '../web/freehand.js'
import { carve } from '../web/hull.js'
import { largestGap } from '../web/scan.js'

function lap(degrees, elevations) {
  // Unknown world rotation, offset, radius and speed. All optical axes
  // meet the target but the frames are neither level nor evenly spaced.
  const target = new Vector3(2, -4, 11)
  const rotation = new Quaternion().setFromAxisAngle(new Vector3(-4, 3, 5).normalize(), 1.7)
  const camera = { width: 101, height: 121, cx: 50.5, cy: 60.5, focal: 115 }
  const images = [],
    views = []
  for (const [i, angle] of degrees.entries()) {
    const a = (angle * Math.PI) / 180
    const z = elevations ? Math.tan((elevations[i] * Math.PI) / 180) : 0.35 + 0.2 * Math.sin(a)
    const center = new Vector3(Math.sin(a), -Math.cos(a), z).multiplyScalar(4 + Math.cos(a))
    const forward = center.clone().negate().normalize()
    const right = new Vector3(Math.cos(a), Math.sin(a), 0)
    const down = forward.clone().cross(right)
    const axes = [right, down, forward].map((v) => v.applyQuaternion(rotation))
    center.applyQuaternion(rotation).add(target)
    const t = axes.map((v) => -v.dot(center))
    images.push({ registered: true, R: axes.flatMap((v) => v.toArray()), t })
    const mask = new Uint8Array(101 * 121)
    for (let y = 40; y <= 80; y++) mask.fill(1, y * 101 + 30, y * 101 + 71)
    views.push({ width: 101, height: 121, mask })
  }
  const world = (x, y, z) => new Vector3(x, y, z).applyQuaternion(rotation).add(target).toArray()
  return { views, solve: { camera, images }, world }
}

test('a recovered, irregular lap puts the subject at the grid center with Z pointing up', () => {
  const angles = [0, 0, 0, 25, 52, 73, 120, 159, 183, 199, 226, 254, 276, 289, 308, 326, 335, 348]
  const { views, solve } = lap(angles)
  solve.images[3].registered = false
  views[10].mask.fill(0)
  const { chosen } = locate(views, solve)
  assert.equal(chosen.length, angles.length - 4)
  assert.ok(largestGap(chosen).gap < 56)
  for (const { i, P, azimuth } of chosen) {
    const error = Math.abs(((azimuth - angles[i] + 90 + 540) % 360) - 180)
    assert.ok(error < 0.2)
    const depth = 55 * P[10] + P[11]
    assert.ok(depth > 0)
    assert.ok(Math.abs((55 * P[2] + P[3]) / depth - 50) < 1e-6)
    assert.ok(Math.abs((55 * P[6] + P[7]) / depth - 60) < 1e-6)
    assert.ok((65 * P[6] + P[7]) / (65 * P[10] + P[11]) < 60)
  }
})

test('one-sided, repeated or too few views and invalid calibration still require more photos', () => {
  for (const angles of [
    Array(12).fill(0),
    Array.from({ length: 20 }, (_, i) => i * 8),
    Array.from({ length: 7 }, (_, i) => i * 50),
  ]) {
    const { views, solve } = lap(angles)
    assert.throws(() => locate(views, solve), { message: retry })
  }
  const { views, solve } = lap(Array.from({ length: 16 }, (_, i) => i * 22.5))
  solve.camera.focal = NaN
  assert.throws(() => locate(views, solve), { message: retry })
})

test('a 210° orbit can still produce a solid and reports its missing arc', () => {
  const { views, solve } = lap(Array.from({ length: 15 }, (_, i) => i * 15))
  const { chosen, gap } = locate(views, solve)
  assert.equal(chosen.length, 15)
  assert.ok(Math.abs(gap - 150) < 0.1)
  const frames = chosen.map(({ i, P }) => ({ ...views[i], P }))
  const mesh = carve(frames, { radius: 55, height: 110, resolution: 40 })
  assert.ok(mesh.indices.length > 1000)
  assert.ok(mesh.positions.every(Number.isFinite))
})

test('a shaky lap recovers the common center despite bad cameras, missing poses and clipped outlines', () => {
  const angles = Array.from({ length: 48 }, (_, i) => i * 7.5)
  const { views, solve } = lap(
    angles,
    angles.map(() => 20),
  )
  const { images } = solve
  const discarded = new Set([0, 2, 6, 9, 10, 14, 19, 23, 29, 36, 42])
  // These incorrect camera positions would spoil a least-squares fit over
  // the entire lap. One still points to the right place from far too far away.
  for (const i of [0, 9, 19, 29, 42]) images[i].t[0] += 40
  images[23].t[2] += 90
  images[2] = { registered: false }
  images[6].R[1] = NaN
  images[10].R.fill(0)
  for (const [i, view] of views.entries()) {
    const dx = i === 14 ? -30 : Math.round(2 * Math.cos(2 * i))
    const dy = Math.round(2 * Math.sin(i))
    const radius = i === 36 ? 5 : 20
    view.mask.fill(0)
    for (let y = 60 + dy - radius; y <= 60 + dy + radius; y++) {
      const center = y * view.width + 50 + dx
      view.mask.fill(1, center - radius, center + radius + 1)
    }
  }
  const { poses, chosen, usableIndices, gap } = locate(views, solve)
  const expected = [...angles.keys()].filter((i) => !discarded.has(i))
  assert.deepEqual(usableIndices, expected)
  assert.deepEqual(
    poses.map((p) => p.i),
    expected,
  )
  assert.ok(chosen.length < poses.length)
  assert.ok(chosen.every(({ i }) => !discarded.has(i)))
  assert.equal(gap, largestGap(chosen).gap)
  for (const { P } of chosen) {
    const depth = 55 * P[10] + P[11]
    assert.ok(Math.abs((55 * P[2] + P[3]) / depth - 50) < 2)
    assert.ok(Math.abs((55 * P[6] + P[7]) / depth - 60) < 2)
  }
})

test('manual span is the horizontal diameter regardless of the starting view or model height', () => {
  const points = [0, 0, 80, 3, 4, 0, -3, -4, 20, 0, 1, 100]
  assert.ok(Math.abs(diameter(points) - 10) < 0.002)
})

test('top correction requires a cluster and only removes solid above observed heights', async () => {
  const { refineTop } = await import('../web/surface.js')
  const grid = { w: 64, h: 64, dx: 1, dz: 1, slice: 4096 }
  const field = new Int8Array(grid.slice * 64).fill(-127)
  for (let z = 8; z < 55; z++) field.fill(127, z * grid.slice, (z + 1) * grid.slice)
  const samples = []
  for (let i = -4; i < 5; i++) for (let j = -4; j < 5; j++) samples.push(i, j, 42)
  const at = (x, y, z) => field[z * 4096 + y * 64 + x]
  assert.equal(refineTop(field, grid, samples.slice(0, 27)), false)
  assert.equal(at(32, 32, 48), 127)
  assert.equal(refineTop(field, grid, samples), true)
  assert.ok(at(32, 32, 48) < 0)
  assert.ok(at(32, 32, 42) > 0)
  assert.equal(at(32, 32, 7), -127)
  assert.equal(at(10, 11, 48), 127)
})

test('top, side and underside passes all survive thinning even with identical headings', () => {
  const headings = Array.from({ length: 40 }, (_, i) => i * 9)
  for (const heights of [
    [20, 54, -22],
    [-22, 20, 54],
    [54, -22, 20],
  ]) {
    const elevations = heights.flatMap((h) => headings.map(() => h))
    const { views, solve } = lap(
      heights.flatMap(() => headings),
      elevations,
    )
    const { chosen } = locate(views, solve)
    assert.ok(chosen.length <= 44 && chosen.length >= 36)
    for (const height of heights) {
      const pass = chosen.filter((v) => elevations[v.i] === height)
      assert.ok(pass.every((v) => Math.abs(v.elevation - height) < 0.01))
      assert.ok(pass.length >= 8)
      assert.ok(largestGap(pass).gap <= 64)
    }
  }
})

test('observations from below refine the underside independently from the top', () => {
  const headings = Array.from({ length: 12 }, (_, i) => i * 30)
  const heights = [-32, 5, 45]
  const { views, solve, world } = lap(
    heights.flatMap(() => headings),
    heights.flatMap((h) => headings.map(() => h)),
  )
  const lower = [
    [0, 0],
    [1, 0],
    [2, 0],
  ]
  const upper = [
    [24, 0],
    [25, 0],
    [26, 0],
  ]
  solve.points = []
  for (let i = -4; i <= 4; i++)
    for (let j = -4; j <= 4; j++) {
      for (const sign of [-1, 1])
        solve.points.push({
          xyz: world(i * 0.019, j * 0.019, sign * 0.29),
          track: sign === 1 ? upper : lower,
          error: 0.1,
        })
    }
  // Opposing observations of a single thin edge, poorly localized features,
  // and isolated two-camera matches should never drive height corrections.
  solve.points.push(
    { xyz: world(0, 0, 0), track: upper.concat(lower), error: 0.1 },
    { xyz: world(0, 0, -0.3), track: lower, error: 3 },
    { xyz: world(0, 0, -0.3), track: lower.slice(0, 2), error: 0.1 },
  )
  const { chosen, surface, underside } = locate(views, solve)
  assert.equal(surface.length, 3 * 81)
  assert.equal(underside.length, 3 * 81)
  assert.ok(surface[2] > 55 && underside[2] < 55)
  const frames = chosen.map(({ i, P }) => ({ ...views[i], P }))
  const options = { radius: 55, height: 110, resolution: 80 }
  const raw = carve(frames, options)
  const corrected = carve(frames, { ...options, surface, underside })
  assert.equal(corrected.refined, true)
  assert.equal(corrected.refinedBelow, true)
  function centerRange(mesh) {
    const heights = []
    const p = mesh.positions
    for (let k = 0; k < p.length; k += 3)
      if (Math.hypot(p[k], p[k + 1]) < 3) heights.push(p[k + 2] + mesh.zOffset)
    assert.ok(heights.length)
    return [Math.min(...heights), Math.max(...heights)]
  }
  const [bottom, top] = centerRange(raw)
  const [low, high] = centerRange(corrected)
  assert.ok(low > bottom + 4)
  assert.ok(high < top - 4)
  assert.ok(low < high - 10)
})
