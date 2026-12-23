import assert from 'node:assert/strict'
import test from 'node:test'
import { examplePhoto } from '../web/example.js'
import { completeOrbit, distance, poseHint, scanFrame } from '../web/orbit.js'

const clear = { elevation: 32, error: 0.45, sharpness: 0.22, azimuth: -177 }

test('avoid duplicate angles from anywhere on the lap, including at the wrap', () => {
  assert.equal(distance(-177, 177), 6)
  assert.equal(distance(177, -177), 6)
  assert.match(poseHint(clear, [177, 122, 68]), /covered/)
  assert.equal(poseHint(clear, [147, 0]), undefined)
})

test('give guidance for steep, low, defocused or misaligned views', () => {
  assert.match(poseHint({ ...clear, elevation: 89 }, []), /Lower/)
  assert.match(poseHint({ ...clear, elevation: 10 }, []), /Raise/)
  assert.match(poseHint({ ...clear, sharpness: 0.11 }, []), /focus/)
  assert.match(poseHint({ ...clear, error: 2.5 }, []), /focus/)
})

test('a brief loss of tracking and repeated frames do not spoil an automatic lap', () => {
  const saved = []
  const grab = (image) =>
    scanFrame(
      image,
      saved.map((v) => v.azimuth),
    )
  for (let i = 0; i < 16; i++) {
    if (i === 8) {
      const blank = examplePhoto(i, 16)
      blank.data.fill(255)
      assert.ok(grab(blank).hint)
    }
    const frame = examplePhoto(i, 16)
    const candidate = grab(frame)
    assert.ok(candidate.view?.mask.some(Boolean))
    saved.push(candidate.view)
    assert.match(grab(frame).hint, /covered/)
    assert.equal(completeOrbit(saved), i === 15)
  }
  assert.ok(!completeOrbit(saved.slice(0, 8).concat(saved.slice(0, 8))))
})
