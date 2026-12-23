import assert from 'node:assert/strict'
import test from 'node:test'
import { flowerPhoto } from '../web/flower-example.js'
import { foreground } from '../web/foreground.js'
import { liveFeatures, verifyPair } from '../web/live-match.js'

function flower(index, elevation) {
  const image = flowerPhoto(index, 36, undefined, elevation)
  return liveFeatures(image, foreground(image))
}

test('nearby views match across the seam and between heights', () => {
  const side = flower(0, 16)
  assert.ok(verifyPair(flower(35, 16), side))
  assert.ok(verifyPair(side, flower(2, 16)))
  assert.equal(verifyPair(side, flower(18, 16)), false)
  for (const [middle, end] of [
    [29, 42],
    [3, -12],
  ]) {
    const bridge = flower(0, middle)
    assert.ok(verifyPair(side, bridge))
    assert.ok(verifyPair(bridge, flower(0, end)))
  }
})

test('identical, exposure-only and geometrically scrambled matches do not count', () => {
  const image = flowerPhoto(0, 36)
  const mask = foreground(image)
  const frame = liveFeatures(image, mask)
  assert.equal(verifyPair(frame, structuredClone(frame)), false)
  const brighter = { ...image, data: image.data.map((v) => v + 9) }
  assert.equal(verifyPair(frame, liveFeatures(brighter, mask)), false)
  const shuffled = { ...frame, x: frame.x.slice().reverse(), y: frame.y.slice().reverse() }
  assert.equal(verifyPair(frame, shuffled), false)
})

test('the same moving background cannot register a smooth, noisy subject', () => {
  const width = 192,
    height = 200
  function scene(offset) {
    const mask = new Uint8Array(width * height)
    const image = { width, height, data: new Uint8ClampedArray(4 * mask.length) }
    let seed = 31
    for (let i = 0; i < mask.length; i++) {
      const x = (i % width) - 84,
        y = Math.floor(i / width) - 100
      const k = (i + offset) % mask.length
      seed = (seed * 16807) % 2147483647
      mask[k] = x * x + y * y < 52 * 52
      const tone = mask[k] ? 100 + ((seed >>> (offset ? 8 : 0)) & 15) : seed & 255
      image.data.set([tone, tone, tone, 255], 4 * k)
    }
    return [liveFeatures(image, mask), liveFeatures(image, mask.fill(1))]
  }
  const [a, fullA] = scene(0)
  const [b, fullB] = scene(12)
  assert.ok(verifyPair(fullA, fullB))
  assert.equal(verifyPair(a, b), false)
})
