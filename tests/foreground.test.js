import test from 'node:test'
import assert from 'node:assert/strict'
import { foreground } from '../web/foreground.js'

function image(width, height, color) {
  const data = new Uint8ClampedArray(width * height * 4)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) data.set([...color(x, y), 255], (y * width + x) * 4)
  }
  return { data, width, height }
}

function agreement(mask, truth) {
  let intersection = 0,
    union = 0
  for (let i = 0; i < mask.length; i++) {
    intersection += mask[i] & truth[i]
    union += mask[i] | truth[i]
    assert.ok(mask[i] === 0 || mask[i] === 1)
  }
  return intersection / union
}

function garden(x, y) {
  const n = 0.7 + 0.2 * Math.sin(x * y + 47) + 0.35 * Math.sin(0.26 * x + Math.cos(0.32 * y))
  return (Math.cos(x / 7.1) > Math.sin(y / 4.1) ? [67, 145, 34] : [138, 89, 55]).map((v) => v * n)
}

test('a centered flower against mottled soil and leaves retains petals and a real gap', () => {
  const w = 240,
    h = 360,
    truth = new Uint8Array(w * h)
  const flower = image(w, h, (x, y) => {
    const a = Math.atan2(y - 178, x - 126)
    const r = Math.hypot(y - 178, x - 126)
    const petal = r < 28 + 48 * Math.abs(Math.cos(4 * a)) && Math.hypot(x - 122, y - 129) > 7
    const filament = x >= 126 && x <= 194 && y === x + 52
    if (petal || filament) {
      truth[y * w + x] = 1
      const light = 0.8 + 0.15 * Math.cos(x / 5 + y / 5) + 0.08 * Math.sin(x * y)
      return (r < 19 ? [255, 176, 35] : [234, 65, 158]).map((v) => v * light)
    }
    if (x < 43 && y < 40) return [213, 59, 138]
    return garden(x, y)
  })
  for (const subject of [null, [234, 65, 158]]) {
    const mask = foreground(flower, { subject })
    assert.ok(agreement(mask, truth) > 0.985)
    assert.equal(mask[129 * w + 122], 0)
    assert.equal(mask[246 * w + 194], 1)
    assert.equal(mask[3 * w + 3], 0)
  }
})

test('dark and white objects are separated from a textured backdrop', () => {
  for (const v of [21, 227]) {
    const w = 310,
      h = 202,
      truth = new Uint8Array(w * h)
    const photo = image(w, h, (x, y) => {
      if (Math.hypot(x - 142, y - 108) < 65) {
        truth[y * w + x] = 1
        const n = v + 11 * Math.sin(x / 8)
        return [n, n, n]
      }
      return garden(x, y)
    })
    assert.ok(agreement(foreground(photo), truth) > 0.99)
  }
})

test('sampled subject selects a nearby bloom over the larger central object', () => {
  const photo = image(300, 190, (x, y) => {
    if (Math.hypot(x - 170, y - 98) < 52) return [239, 184, 41]
    if (Math.hypot(x - 84, y - 98) < 29) return [147, 57, 204]
    return garden(x, y)
  })
  const middle = 300 * 98 + 170,
    left = 300 * 98 + 84
  const automatic = foreground(photo)
  assert.equal(automatic[middle], 1)
  assert.equal(automatic[left], 0)
  const picked = foreground(photo, { subject: [160, 61, 221] })
  assert.equal(picked[middle], 0)
  assert.equal(picked[left], 1)
})

test('sampled background removes an adjacent distracting color', () => {
  const photo = image(200, 200, (x, y) => {
    if (Math.hypot(x - 92, y - 92) < 36) return [236, 64, 129]
    if (x >= 90 && x < 112 && y >= 115 && y < 175) return [60, 58, 42]
    return [25, 131, 36]
  })
  const picked = foreground(photo, { background: [62, 59, 46] })
  assert.equal(picked[92 * 200 + 92], 1)
  assert.equal(picked[150 * 200 + 95], 0)
})

test('increasing sensitivity recovers a low contrast subject and leaves a blank frame empty', () => {
  const backdrop = [140, 140, 140]
  const photo = image(200, 200, (x, y) => (Math.hypot(x - 100, y - 100) < 42 ? [120, 120, 120] : backdrop))
  const middle = 100 * 200 + 100
  assert.equal(foreground(photo, { sensitivity: -50 })[middle], 0)
  const more = foreground(photo, { sensitivity: 50 })
  assert.equal(more[middle], 1)
  assert.equal(more[0], 0)
  const blank = image(200, 200, () => backdrop)
  assert.ok(!foreground(blank, { sensitivity: 50 }).includes(1))
})
