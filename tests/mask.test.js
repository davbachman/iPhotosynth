import test from 'node:test'
import assert from 'node:assert/strict'
import { segment } from '../web/mask.js'
import { examplePhoto } from '../web/example.js'
import { detectMat, markers } from '../web/mat.js'

const width = 264,
  height = 264
// Looking horizontally across the turntable. The center axis is x=132.
const P = [2, 0, 0, 132, 0, 0, -2, 242, 0, 0, 0, 1]

function image(color) {
  const data = new Uint8ClampedArray(width * height * 4)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) data.set([...color(x, y), 255], 4 * (y * width + x))
  }
  return { width, height, data }
}

function agreement(mask, truth) {
  let intersection = 0,
    union = 0
  for (let i = 0; i < mask.length; i++) {
    intersection += mask[i] & truth[i]
    union += mask[i] | truth[i]
  }
  return intersection / union
}

test('colored object against a gradient with shadow, true hole, glints, and separate debris', () => {
  const truth = new Uint8Array(width * height)
  const photo = image((x, y) => {
    if (Math.hypot(x - 132, y - 141) < 65 && Math.hypot(x - 139, y - 109) > 19) {
      truth[y * width + x] = 1
      return (x + y * width) % 107 === 0 ? [235, 235, 235] : [200, 149, 134]
    }
    if (x < 53 && y > 40 && y < 120) return [10, 15, 10]
    const light =
      220 + y / 10 + 4 * Math.sin(x * y) - 70 * Math.exp(-((x - 170) ** 2 + (y - 200) ** 2) / 2000)
    return [light, light + 3, light - 2]
  })
  const mask = segment(photo, P)
  assert.ok(agreement(mask, truth) > 0.999)
  assert.equal(mask[109 * width + 139], 0)
})

test('light object against a dark or saturated backdrop', () => {
  for (const color of [
    [12, 13, 17],
    [61, 145, 82],
  ]) {
    const photo = image((x, y) => {
      if (Math.hypot(x - 132, y - 160) < 43) return [236, 232, 235]
      return color.map((c) => c * (0.74 + (0.4 * x) / width))
    })
    const mask = segment(photo, P)
    assert.equal(mask[160 * width + 132], 1)
    assert.equal(mask[160 * width + 60], 0)
  }
})

test('brightness gradients on both axes cannot turn the backdrop into the object', () => {
  const truth = new Uint8Array(width * height)
  const photo = image((x, y) => {
    if (Math.hypot(x - 132, y - 180) < 18) {
      truth[y * width + x] = 1
      return [55, 55, 55]
    }
    const light = 115 + (45 * x + 90 * y) / width
    return [light, light, light]
  })
  const mask = segment(photo, P)
  assert.equal(agreement(mask, truth), 1)
})

test('sensitivity and picked RGB can recover a low contrast region; blank images return zero', () => {
  const photo = image((x, y) =>
    x >= 90 && x < 160 && y >= 70 && y < 210 ? [150, 150, 150] : [220, 220, 220],
  )
  const sum = (mask) => mask.reduce((n, b) => n + b, 0)
  assert.equal(sum(segment(photo, P)), 0)
  assert.equal(sum(segment(photo, P, [], 10)), 70 * 140)
  assert.equal(sum(segment(photo, P, [], 0, [250, 250, 250])), 70 * 140)
  assert.equal(
    sum(
      segment(
        image(() => [230, 230, 230]),
        P,
      ),
    ),
    0,
  )
})

test('partially occluded tags preserve the shape of both colored and dark objects', () => {
  const photo = examplePhoto(6, 16)
  const { data, width, height } = photo
  const truth = new Uint8Array(width * height)
  for (let i = 0; i < truth.length; i++) truth[i] = data[4 * i] > data[4 * i + 2]
  const pose = detectMat(photo)
  assert.ok(agreement(segment(photo, pose.P, markers), truth) > 0.999)
  for (let i = 0; i < truth.length; i++) {
    if (truth[i]) {
      // Same gray as the marker ink.
      data[4 * i] = data[4 * i + 1] = data[4 * i + 2] = 23
    }
  }
  assert.ok(agreement(segment(photo, pose.P, markers), truth) > 0.98)
})
