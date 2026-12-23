import test from 'node:test'
import assert from 'node:assert/strict'
import { matchPair } from '../web/sift.js'

// A block of 32 nonzero bins gives a descriptor of norm ~512.
// Offsetting it one step makes a near neighbor, offsetting by 32 an orthogonal one.
function descriptors(...starts) {
  const out = new Uint8Array(128 * starts.length)
  starts.forEach((start, i) => out.fill(90, start + 128 * i, start + 128 * i + 32))
  return out
}

test('match row indices in order while rejecting blanks and distant descriptors', () => {
  const a = descriptors(0, 32, 64, 96)
  const b = descriptors(66, 0, 47, 96)
  assert.deepEqual(matchPair(a, b), { ia: Uint32Array.of(0, 2, 3), ib: Uint32Array.of(1, 0, 3) })
  assert.equal(matchPair(a, new Uint8Array(128)).ia.length, 0)
  assert.equal(matchPair(a, new Uint8Array()).ib.length, 0)
  assert.equal(matchPair(new Uint8Array(), b).ia.length, 0)
  assert.throws(() => matchPair(a, b.subarray(1)), /128/)
})

test('reject ties and close runners-up in either direction', () => {
  const a = descriptors(0)
  for (const b of [descriptors(0, 0), descriptors(2, 3)]) {
    assert.equal(matchPair(a, b).ia.length, 0)
    assert.equal(matchPair(b, a).ib.length, 0)
  }
  assert.equal(matchPair(descriptors(0, 3), a).ia.length, 1)
})

// Independent scalar oracle: sort similarities for each direction separately.
function oneWay(A, B) {
  const f = Math.fround
  return Array.from({ length: A.length / 128 }, (_, i) => {
    const ranked = Array.from({ length: B.length / 128 }, (_, j) => {
      let dot = 0
      for (let k = 0; k < 128; k++) dot += A[i * 128 + k] * B[j * 128 + k]
      return { j, distance: f(Math.acos(Math.min(1, dot / (512 * 512)))) }
    }).sort((a, b) => a.distance - b.distance)
    const [first, next] = ranked
    return first.distance <= f(0.7) && first.distance < f(f(0.8) * next.distance) ? first.j : -1
  })
}

test('unaligned descriptors and growing WASM memory agree with scalar matching', async (t) => {
  let seed = 7822
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  function fixture(n, offset) {
    const data = new Uint8Array(n * 128 + offset).subarray(offset)
    for (let i = 0; i < n; i++) {
      const v = Array.from({ length: 128 }, () => random() ** 2)
      const scale = 512 / Math.hypot(...v)
      data.set(
        v.map((x) => Math.round(x * scale)),
        i * 128,
      )
    }
    return data
  }
  const A = fixture(292, 3)
  const B = fixture(285, 1)
  for (let i = 0; i < 200; i++) {
    for (let k = 0; k < 128; k++)
      B[128 * (200 - i) + k] = Math.min(255, A[128 * i + k] + Math.floor(random() * 5))
  }
  const ab = oneWay(A, B),
    ba = oneWay(B, A)
  const rows = ab.flatMap((j, i) => (ba[j] === i ? [i] : []))
  const expected = { ia: Uint32Array.from(rows), ib: Uint32Array.from(rows, (i) => ab[i]) }
  assert.ok(rows.length >= 200)
  assert.deepEqual(matchPair(A, B), expected)
  const fallback = await import('../web/sift.js?scalar')
  t.mock.method(globalThis, 'atob', () => {
    throw new Error('no SIMD')
  })
  assert.deepEqual(fallback.matchPair(A, B), expected)
})
