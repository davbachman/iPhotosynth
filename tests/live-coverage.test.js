import assert from 'node:assert/strict'
import test from 'node:test'
import { addCandidate, capturePlan, connectedViews, neighbors } from '../web/live-coverage.js'
import { guidance, sector } from '../web/live-geometry.js'
import { candidatePairs } from '../web/pairs.js'

function photo(liveId, azimuth, links = [], pass = 0, elevation = 16) {
  return { live: true, liveId, pass, azimuth, elevation, P: [], links }
}

test('a separate group needs a visual bridge to the scan, including after deleting photos', () => {
  const main = [photo(1, -10), photo(2, 0, [1]), photo(3, 10, [2])]
  const upper = [photo(5, 0, [], 1, 42), photo(6, 10, [5], 1, 42)]
  assert.deepEqual(connectedViews(main.slice(0, 1)), [])
  assert.deepEqual(connectedViews(main.slice(0, 2)), main.slice(0, 2))
  const separate = [...main, ...upper]
  assert.deepEqual(connectedViews(separate), main)
  const bridge = photo(9, 0, [2, 5], 0, 29)
  const linked = [...separate, bridge]
  assert.deepEqual(connectedViews(linked), linked)
  assert.deepEqual(connectedViews(linked.filter((v) => v.liveId !== 2)), [...upper, bridge])
  bridge.P = null
  assert.deepEqual(connectedViews(linked), main)
})

test('registration from a completed build overrides live links when continuing a scan', () => {
  const views = [photo(0, 10), photo(1, 20, [0]), photo(2, 30, [1]), photo(3, 40), photo(4, 50, [3])]
  for (const [i, v] of views.entries()) v.registered = i === 0 || i === 3
  views.push(photo(5, 60, [3]), photo(6, 70, [5]))
  assert.deepEqual(
    connectedViews(views).map((v) => v.liveId),
    [0, 3, 5, 6],
  )
  assert.deepEqual(
    neighbors(views, photo(7, 20)).map((v) => v.id),
    [0, 3],
  )
})

test('one missing tick stays open even between close neighbors and through the seam', () => {
  const all = Array.from({ length: 36 }, (_, i) => photo(i, i * 10 - 180))
  const group = all.slice(1)
  group[0].azimuth = -174.9
  group.at(-1).azimuth = 174.9
  group.push(photo(38, -175, [], 0, 30))
  const target = photo(40, 180)
  const gap = guidance(group, target, 0)
  assert.equal(gap.complete, false)
  assert.equal(gap.ticks.size, 35)
  assert.equal(gap.target, -180)
  assert.equal(gap.ticks.has(sector(target.azimuth)), false)
  assert.ok(capturePlan(group, group, target, 0))
  assert.equal(guidance([...group, target], target, 0).complete, true)
  assert.equal(sector(-5), sector(355))
})

test('a pending photo cannot confirm itself or block a matching retake', () => {
  const views = [photo(0, 169), photo(1, 179), photo(2, -171, [0]), photo(3, 10)]
  const matched = connectedViews(views)
  const retry = photo(4, -179)
  const plan = capturePlan(views, matched, retry, 0)
  assert.deepEqual(
    neighbors(views, retry).map((v) => v.id),
    [2, 0],
  )
  assert.equal(addCandidate(views, plan, retry), null)
  retry.links = [2]
  const next = addCandidate(views, plan, retry)
  assert.deepEqual(next.matched, [views[0], views[2], retry])
  assert.equal(next.views.length, 5)
  assert.equal(capturePlan(next.views, next.matched, retry, 0), null)
  assert.ok(capturePlan(next.views, next.matched, retry, 1))
})

test('a new lap can establish a first match after a first lap without any matches', () => {
  const views = Array.from({ length: 36 }, (_, i) => photo(i, i * 10))
  const seed = photo(36, 0)
  const next = addCandidate(views, capturePlan(views, [], seed, 0), seed)
  assert.deepEqual(next.matched, [])
  const repeat = photo(37, 0)
  assert.equal(addCandidate(next.views, capturePlan(next.views, [], repeat, 0), repeat), null)
  const link = photo(38, 10, [36])
  const linked = addCandidate(next.views, capturePlan(next.views, [], link, 0), link)
  assert.deepEqual(linked.matched, [seed, link])
})

test('at the pass limit a successful retake replaces only a pending photo and leaves originals intact', () => {
  const views = Array.from({ length: 48 }, (_, i) =>
    photo(i, i === 47 ? 0 : ((i % 35) + 1) * 10, i === 47 || i === 0 ? [] : [0]),
  )
  const matched = connectedViews(views)
  const retry = photo(49, 0)
  const plan = capturePlan(views, matched, retry, 0)
  assert.equal(addCandidate(views, plan, retry), null)
  retry.links = [0, 34]
  const next = addCandidate(views, plan, retry)
  assert.equal(next.views.length, 48)
  assert.deepEqual(next.matched, [...views.slice(0, -1), retry])
  assert.equal(views.at(-1).liveId, 47)
})

test('a retake is rechecked against its verified neighbors in the full solve and retries', () => {
  const views = Array.from({ length: 36 }, (_, i) => photo(10 * i, i * 10))
  views.push(photo(401, 180, [170, 190, 999]))
  for (const window of [5, 3]) {
    const pairs = candidatePairs(views, [], window)
    for (const i of [17, 19]) assert.ok(pairs.some(({ a, b }) => a === i && b === 36))
    assert.ok(pairs.every(({ a, b }) => a >= 0 && b < views.length))
  }
})
