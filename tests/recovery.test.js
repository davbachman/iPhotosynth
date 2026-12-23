import test from 'node:test'
import assert from 'node:assert/strict'
import { attempts } from '../web/recovery.js'
import { solve } from '../web/tracking.js'
import { locate, retry } from '../web/freehand.js'

const camera = { width: 81, height: 81, focal: 100, cx: 40.5, cy: 40.5 }
function photos(n) {
  const mask = new Uint8Array(81 ** 2)
  for (let y = 20; y <= 60; y++) mask.fill(1, y * 81 + 20, y * 81 + 61)
  return Array.from({ length: n }, () => ({ width: 81, height: 81, pass: 0, mask }))
}

function pair(a, b, count = 80) {
  return { a: Math.min(a, b), b: Math.max(a, b), ia: new Uint32Array(count), ib: new Uint32Array(count) }
}

function loop(indices) {
  return indices.map((i, j) => pair(i, indices[(j + 1) % indices.length]))
}

// The mapper's local camera indices need not be the indices of the photos
// which finish in the mesh. Feed the real geometric fit a known circular lap.
function mapped(indices, usable = indices) {
  const images = indices.map((i) => {
    if (!usable.includes(i)) return { registered: false }
    const a = (usable.indexOf(i) * 2 * Math.PI) / usable.length
    const c = Math.cos(a),
      s = Math.sin(a)
    return { registered: true, R: [c, s, 0, 0, 0, -1, -s, c, 0], t: [0, 0, 5] }
  })
  return { camera, images, points: [] }
}

const options = { stage() {} }

test('an incomplete height does not discard a well-aligned first solve or force more mapping', async () => {
  const views = photos(15)
  const ids = views.map((v, i) => i)
  for (const v of views.slice(12)) v.pass = 1
  let calls = 0
  const result = await solve(views, ids, loop(ids), [], options, async (_, frames) => {
    calls++
    return mapped(frames, ids.slice(0, 12))
  })
  assert.equal(calls, 1)
  assert.equal(result.images.filter((v) => v.registered).length, 12)
  assert.deepEqual(locate(views, result).usableIndices, ids.slice(0, 12))
})

test('a failed solve retries connected photos and remaps both poses and point observations', async () => {
  const views = photos(16)
  const good = [0, 2, 3, 4, 5, 7, 8, 10, 11, 12, 14, 15]
  const ids = views.map((v, i) => i)
  const stable = loop(good)
  const matches = [...stable, pair(1, 0), pair(1, 2, 12), pair(6, 7), pair(9, 11), pair(13, 12)]
  let calls = 0
  const result = await solve(views, ids, matches, [], options, async (names, frames, pairs) => {
    calls++
    if (calls === 1) throw Error('COLMAP: initial camera fit failed')
    assert.deepEqual(frames, good)
    assert.deepEqual(
      names,
      good.map((i) => 'frame-' + i + '.jpg'),
    )
    assert.equal(pairs.length, stable.length)
    pairs.forEach(({ a, b, ia, ib }, j) => {
      assert.equal(good[a], stable[j].a)
      assert.equal(good[b], stable[j].b)
      assert.equal(ia, stable[j].ia)
      assert.equal(ib, stable[j].ib)
    })
    const model = mapped(frames)
    model.points = [
      {
        track: [
          [0, 17],
          [1, 4],
          [7, 0],
          [11, 23],
        ],
        xyz: [0, 0, 0],
        error: 0.1,
      },
    ]
    return model
  })
  assert.equal(calls, 2)
  assert.equal(result.images.length, 16)
  assert.deepEqual(
    result.images.map((v) => v.registered),
    ids.map((i) => good.includes(i)),
  )
  assert.deepEqual(result.points[0].track, [
    [0, 17],
    [2, 4],
    [10, 0],
    [15, 23],
  ])
  assert.deepEqual(locate(views, result).usableIndices, good)
  assert.equal(matches[3].a, 4)
})

test('fall back to the strongest connected group and retain an earlier partial model on later failures', async () => {
  const views = photos(25)
  const ids = views.map((_, i) => i)
  const first = ids.slice(0, 9),
    second = ids.slice(9, 24)
  const matches = [...loop(first), ...loop(second), pair(8, 9, 12), pair(24, 14)]
  const plan = [...attempts(views, matches, [])].map(({ indices }) => indices)
  assert.deepEqual(plan, [ids, second, first])
  let attempt = 0
  const retained = await solve(views, ids, matches, [], options, async (_, frames) => {
    if (++attempt === 1) return mapped(frames, first)
    if (attempt === 2) return mapped(frames, [])
    throw Error('COLMAP: unusable')
  })
  assert.equal(attempt, 3)
  assert.deepEqual(locate(views, retained).usableIndices, first)
  const stronger = await solve(views, ids, matches, [], options, async (_, frames) =>
    frames.length === ids.length ? mapped(frames, first) : mapped(frames),
  )
  assert.deepEqual(locate(views, stronger).usableIndices, second)
})

test('aborting a retry cancels the scan even if the first alignment was viable', async () => {
  const views = photos(20)
  const ids = views.map((_, i) => i)
  const controller = new AbortController()
  const matches = [...loop(ids.slice(0, 9)), ...loop(ids.slice(9))]
  await assert.rejects(
    solve(views, ids, matches, [], { ...options, signal: controller.signal }, async (_, frames) => {
      if (frames.length === 20) return mapped(ids, ids.slice(0, 9))
      controller.abort()
      throw controller.signal.reason
    }),
    { name: 'AbortError' },
  )
})

test('too few matches never enter COLMAP', async () => {
  const views = photos(8)
  await assert.rejects(solve(views, [], [], [], options, assert.fail), { message: retry })
})

test('a later worker error preserves a viable model, but an initial worker error is reported', async () => {
  const views = photos(20)
  const ids = views.map((_, i) => i)
  const matches = [...loop(ids.slice(0, 9)), ...loop(ids.slice(9))]
  const workerError = Error('Worker stopped')
  let calls = 0
  const result = await solve(views, ids, matches, [], options, async (_, frames) => {
    if (++calls === 1) return mapped(frames, ids.slice(0, 9))
    throw workerError
  })
  assert.equal(calls, 2)
  assert.deepEqual(locate(views, result).usableIndices, ids.slice(0, 9))
  await assert.rejects(
    solve(views, ids, matches, [], options, async () => {
      throw workerError
    }),
    workerError,
  )
})

test('retry keeps weak overlap before isolating the largest group, with a fresh seed each time', async () => {
  const views = photos(26)
  const ids = views.map((_, i) => i)
  const first = ids.slice(0, 8),
    second = ids.slice(8, 24)
  views[24].mask = new Uint8Array(81 ** 2)
  const matches = [...loop(first), ...loop(second), pair(7, 8, 12), pair(24, 0)]
  const attempts = []
  const result = await solve(views, ids, matches, [], options, async (_, frames, pairs, { seed }) => {
    attempts.push({ frames, seed })
    if (attempts.length < 3) throw Error('COLMAP: cannot register cameras')
    return mapped(frames)
  })
  assert.deepEqual(attempts, [
    { frames: ids, seed: 0 },
    { frames: ids.slice(0, 24), seed: 42 },
    { frames: second, seed: 1 },
  ])
  assert.deepEqual(locate(views, result).usableIndices, second)
})
