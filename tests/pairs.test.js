import test from 'node:test'
import assert from 'node:assert/strict'
import { candidatePairs, coversPasses, groupPasses, matchingPlan, probePairs } from '../web/pairs.js'

function has(pairs, i, j) {
  return pairs.some(({ a, b }) => a === Math.min(i, j) && b === Math.max(i, j))
}

function lap(pass, n) {
  return Array.from({ length: n }, () => ({ pass }))
}

test('reduce descriptor comparisons only for long imports made of multiple laps', () => {
  const clips = [...lap(0, 48), ...lap(1, 48), ...lap(2, 48)]
  assert.deepEqual(matchingPlan(lap(0, 48)), { multiple: false, probes: [], featureLimit: 2700 })
  assert.equal(matchingPlan(clips.slice(0, 70)).featureLimit, 2700)
  const { multiple, probes, featureLimit } = matchingPlan(clips)
  assert.ok(multiple && probes.length)
  assert.equal(featureLimit, 1500)
  const guided = clips.map((v, i) => ({ ...v, azimuth: (i % 48) * 7.5 }))
  assert.deepEqual(matchingPlan(guided), { multiple: true, probes: [], featureLimit: 2700 })
})

test('single laps retain the original cyclic match order, including retries', () => {
  for (const n of [1, 2, 8, 16, 36, 48]) {
    const views = lap(undefined, n)
    assert.deepEqual(probePairs(views), [])
    for (const window of [5, 4, 3]) {
      const expected = []
      for (let a = 0; a < n; a++) {
        for (let b = a + 1; b < n; b++) {
          if (Math.min(b - a, n - b + a) <= window) expected.push({ a, b })
        }
      }
      assert.deepEqual(candidatePairs(views, [], window), expected)
    }
  }
})

test('three full guided laps match nearby headings across heights in either direction', () => {
  const views = [0, 1, 2].flatMap((pass) =>
    lap(pass, 48).map((v, i) => ({
      ...v,
      azimuth: 155 * pass + ((pass === 1 ? -1 : 1) * i * 360) / 48,
    })),
  )
  assert.deepEqual(probePairs(views), [])
  const pairs = candidatePairs(views)
  assert.ok(pairs.length <= 9 * views.length)
  assert.ok(pairs.every(({ a, b }) => 0 <= a && a < b && b < views.length))
  assert.equal(new Set(pairs.map(({ a, b }) => a * views.length + b)).size, pairs.length)
  for (const group of groupPasses(views)) {
    assert.ok(has(pairs, group[0], group.at(-1)))
    for (const [i, view] of views.entries()) {
      if (group.includes(i)) continue
      assert.ok(
        group.some((j) => {
          const delta = (view.azimuth - views[j].azimuth) % 360
          return Math.min(Math.abs(delta), 360 - Math.abs(delta)) < 4 && has(pairs, i, j)
        }),
      )
    }
  }
})

test('revisiting a height preserves its own loop and acquisition order across transitions', () => {
  const views = [...lap(undefined, 10), ...lap(2, 13), ...lap(0, 6), ...lap(1, 12)].map((v, i) => ({
    ...v,
    azimuth: i * 30,
  }))
  const groups = groupPasses(views)
  assert.equal(groups.length, 3)
  assert.deepEqual(groups[0].slice(9), [9, 23, 24, 25, 26, 27, 28])
  const full = candidatePairs(views)
  const retry = candidatePairs(views, [], 3)
  assert.ok(retry.every(({ a, b }) => has(full, a, b)))
  assert.ok(has(retry, 9, 23))
  assert.ok(has(retry, 0, 28))
  assert.ok(has(retry, 0, 26))
  assert.equal(has(retry, 0, 25), false)
  for (let i = 1; i < views.length; i++) assert.ok(has(retry, i - 1, i))
})

test('sparse video probes recover an offset and reversed lap despite an outlier and unequal speeds', () => {
  const views = [...lap(0, 36), ...lap(1, 24)]
  const probes = probePairs(views)
  assert.equal(probes.length, 12 * 24)
  const expected = (i) => 36 + ((8 - Math.round((i * 24) / 36) + 24) % 24)
  const evidence = []
  for (let a = 0; a < 36; a += 3) {
    const b = a === 12 ? 44 : expected(a)
    assert.ok(has(probes, a, b))
    evidence.push({ a, b, ia: { length: 45 } })
  }
  const pairs = candidatePairs(views, evidence)
  for (let a = 0; a < 36; a++) assert.ok(has(pairs, a, expected(a)))
  assert.ok(has(pairs, 12, 44))
  assert.ok(pairs.length <= 8 * views.length)
})

test('weak visual overlap tries both directions in normalized time', () => {
  const views = [...lap(0, 16), ...lap(1, 32)]
  const pairs = candidatePairs(views)
  assert.ok(has(pairs, 3, 22))
  assert.ok(has(pairs, 13, 22))
})

test('a short overlap near the start of a recording links nearby frames on both sides', () => {
  const views = [...lap(0, 48), ...lap(1, 48)]
  const pairs = candidatePairs(views, [{ a: 20, b: 49, ia: { length: 31 } }])
  for (let a = 18; a <= 22; a++) {
    for (let b = 48; b <= 50; b++) assert.ok(has(pairs, a, b))
  }
})

test('a discarded or barely registered height cannot pass as a complete result', () => {
  const views = [...lap(0, 12), ...lap(1, 12), ...lap(2, 8)]
  const images = views.map(() => ({ registered: true }))
  const chosen = [{ i: 0 }, { i: 12 }, { i: 24 }]
  assert.ok(coversPasses(views, images, chosen))
  assert.equal(coversPasses(views, images, chosen.slice(0, 2)), false)
  for (const image of images.slice(26)) image.registered = false
  assert.equal(coversPasses(views, images, chosen), false)
})
