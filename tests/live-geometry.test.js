import assert from 'node:assert/strict'
import test from 'node:test'
import { estimateFrame, guidance, orientationPose } from '../web/live-geometry.js'
import { flowerPhoto } from '../web/flower-example.js'
import { foreground } from '../web/foreground.js'
import { carve } from '../web/hull.js'
import { dimensions } from '../web/scan.js'

function near(value, expected) {
  assert.ok(Math.abs(value - expected) < 1e-8, value + ' should equal ' + expected)
}

test('portrait and both landscape orientations recover the same rear-camera heading and tilt', () => {
  for (const [alpha, beta, gamma, screen] of [
    [0, 66, 0, 0],
    [90, 0, -66, 90],
    [270, 0, 66, 270],
    [270, 0, 66, -90],
  ]) {
    const pose = orientationPose({ alpha, beta, gamma }, screen)
    near(pose.azimuth, -90)
    near(pose.elevation, 24)
    near(pose.roll, 0)
  }
  const east = orientationPose({ alpha: 90, beta: 90, gamma: 0 })
  near(east.azimuth, 0)
  near(east.elevation, 0)
  assert.equal(orientationPose({ alpha: null, beta: 60, gamma: 0 }), null)
  assert.equal(orientationPose({ alpha: 45, beta: 0, gamma: 0 }), null)
})

function frame(left, top, right, bottom) {
  const width = 200,
    height = 260,
    mask = new Uint8Array(width * height)
  for (let y = top; y <= bottom; y++) mask.fill(1, y * width + left, y * width + right + 1)
  return { width, height, mask }
}

function project(P, x, y, z) {
  const dot = (j) => P[j] * x + P[j + 1] * y + P[j + 2] * z + P[j + 3]
  return [dot(0) / dot(8), dot(4) / dot(8)]
}

test('the grid center stays at the mask center, and roll rotates projected verticals', () => {
  const view = frame(30, 60, 149, 159)
  const { P } = estimateFrame(view, { azimuth: -90, elevation: 0 })
  const [u, v] = project(P, 0, 0, 55)
  near(u, 89.5)
  near(v, 109.5)
  near(project(P, 10, 0, 55)[0], u + 16)
  near(project(P, 0, 0, 65)[1], v - 16)
  const tilted = estimateFrame(view, { azimuth: -90, elevation: 0, roll: 90 })
  const [x, y] = project(tilted.P, 0, 0, 65)
  near(x, u + 16)
  near(y, v)
})

test('clipped or very small silhouettes cannot contribute a tentative camera', () => {
  const pose = { azimuth: 0, elevation: 30 }
  for (const mask of [frame(0, 30, 110, 170), frame(101, 133, 105, 137), frame(0, 0, -1, -1)]) {
    const result = estimateFrame(mask, pose)
    assert.ok(result.hint)
    assert.ok(!result.P)
  }
})

test('guidance directs the photographer to a gap straddling ±180 and then suggests elevated shots', () => {
  const angles = Array.from({ length: 36 }, (_, i) => ({ azimuth: i * 10 - 180, elevation: 24 }))
  const partial = angles.slice(2, -1)
  const right = guidance(partial, { azimuth: 145, elevation: 24 })
  assert.equal(right.complete, false)
  near(right.target, -180)
  assert.match(right.hint, /right/)
  assert.match(guidance(partial, { azimuth: -140, elevation: 24 }).hint, /left/)
  const lap = guidance(angles, angles[0])
  assert.equal(lap.complete, true)
  assert.equal(lap.target, null)
  assert.match(lap.hint, /Raise/)
  for (const p of angles.slice(5, 10)) p.elevation = 46
  assert.doesNotMatch(guidance(angles, angles[0]).hint, /Raise/)
})

test('a moving synthetic flower scan forms a progressively tighter 3D hull', () => {
  const views = Array.from({ length: 12 }, (_, i) => {
    const image = flowerPhoto(i, 12)
    const input = { width: image.width, height: image.height, mask: foreground(image) }
    const pose = orientationPose({ alpha: (360 - i * 30) % 360, beta: 66, gamma: 0 })
    const view = estimateFrame(input, pose)
    assert.ok(view.P)
    return { ...view, ...input }
  })
  function preview(n) {
    const model = carve(views.slice(0, n), {
      resolution: 42,
      height: 110,
      radius: 55,
      tolerance: Math.floor(n / 10),
    })
    assert.ok(model.indices.length > 1500)
    return dimensions(model.positions)
  }
  const partial = preview(3)
  const [width, depth, height] = preview(12)
  assert.ok(width > 50 && width < partial[0] && depth < partial[1])
  assert.ok(Math.abs(width / depth - 1) < 0.1)
  assert.ok(height / width > 0.4 && height / width < 0.65)
})
