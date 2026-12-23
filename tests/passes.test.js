import assert from 'node:assert/strict'
import test from 'node:test'
import { newDirection, heightBand, passesOf, nextPass, passName } from '../web/passes.js'
import { previewMesh, previewViews } from '../web/preview.js'
import { orientationPose } from '../web/live-geometry.js'

test('a phone looking up at the petals starts an independent pass at the same heading', () => {
  const poses = [74, 44, 102].map((beta) => orientationPose({ alpha: 30, beta, gamma: 0 }))
  assert.deepEqual(
    poses.map((p) => heightBand(p.elevation)),
    [0, 1, 2],
  )
  for (const pose of poses) assert.ok(Math.abs(pose.azimuth + 60) < 1e-8)
  assert.equal(heightBand(38, 1), 1)
  assert.equal(heightBand(38, 0), 0)
  assert.equal(heightBand(35, 1), 0)
  assert.equal(heightBand(-5, 2), 2)
  assert.equal(heightBand(-5, 0), 0)
  assert.equal(heightBand(-2, 2), 0)
})

test('passes can be interleaved, removed and replaced', () => {
  const views = [0, 2, 0, 2, 1].map((pass) => ({ pass, live: true }))
  assert.deepEqual(passesOf(views), [0, 1, 2])
  assert.equal(nextPass(views), undefined)
  assert.equal(nextPass(views.slice(0, 4)), 1)
  assert.equal(passName(views[1]), 'Below')
  assert.equal(passName({ pass: 1 }), 'Pass 2')
})

test('the live mesh keeps samples from every height, including short partial passes', () => {
  const views = [40, 40, 2].flatMap((n, pass) => Array.from({ length: n }, (_, i) => ({ pass, i })))
  for (const budget of [36, 48]) {
    const kept = previewViews(views, budget)
    assert.equal(new Set(kept).size, budget)
    for (const pass of [0, 1, 2]) {
      const group = kept.filter((v) => v.pass === pass)
      assert.equal(group.length, pass === 2 ? 2 : (budget - 2) / 2)
      assert.equal(group[0].i, 0)
      assert.equal(group.at(-1).i, pass === 2 ? 1 : 39)
    }
  }
})

test('preview downsampling scales the camera projection alongside the silhouette', () => {
  const view = {
    width: 288,
    height: 216,
    mask: new Uint8Array(288 * 216).fill(1),
    P: [20, 0, 0, 300, 0, 20, 0, 160, 0, 0, 1, 3],
  }
  const {
    views: [small],
  } = previewMesh([view], (x) => x)
  assert.equal(small.mask.length, 144 * 108)
  assert.ok(small.mask.every(Boolean))
  assert.deepEqual(small.P, [10, 0, 0, 150, 0, 10, 0, 80, 0, 0, 1, 3])
  assert.equal(view.P[0], 20)
})

test('a slow vertical move can bridge passes without duplicating a stationary view', () => {
  const group = [{ azimuth: 179, elevation: 14 }]
  assert.equal(newDirection(group, { azimuth: -178, elevation: 17 }), false)
  assert.equal(newDirection(group, { azimuth: -178, elevation: 28 }), true)
  assert.equal(newDirection(group, { azimuth: -178, elevation: 2 }), true)
  assert.equal(newDirection(group, { azimuth: -168, elevation: 14 }), true)
})
