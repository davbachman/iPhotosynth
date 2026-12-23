import assert from 'node:assert/strict'
import { resolveObjectURL } from 'node:buffer'
import test from 'node:test'
import { sampleClip } from '../web/clip.js'

// Exercise cancellation and frame scheduling without a real-time media clock.
function decoder(t, duration) {
  const video = new EventTarget()
  const seeks = []
  let url
  Object.assign(video, {
    duration,
    videoWidth: 720,
    videoHeight: 1280,
    load() {
      if (!this.src) return
      url = this.src
      this.readyState = 1
      queueMicrotask(() => this.dispatchEvent(new Event('loadedmetadata')))
    },
    pause() {},
    removeAttribute(key) {
      delete this[key]
    },
  })
  Object.defineProperty(video, 'currentTime', {
    set(seconds) {
      seeks.push(seconds)
      video.seeking = true
      video.readyState = 1
      queueMicrotask(() => {
        video.seeking = false
        video.dispatchEvent(new Event('seeked'))
        queueMicrotask(() => {
          video.readyState = 2
          video.dispatchEvent(new Event('canplay'))
        })
      })
    },
  })
  globalThis.document = { createElement: () => video }
  t.after(() => {
    delete globalThis.document
    assert.equal(video.src, undefined)
    assert.equal(resolveObjectURL(url), undefined)
  })
  return { video, seeks }
}

const clip = new Blob(['video'], { type: 'video/quicktime' })

test('a 40 second orbit samples 120 evenly spaced frames and awaits analysis', async (t) => {
  const { seeks } = decoder(t, 40)
  let calls = 0
  await sampleClip(clip, {
    async onFrame(video, seconds, duration) {
      assert.equal(duration, 40)
      assert.equal(video.readyState, 2)
      assert.equal(seconds, (calls + 0.5) / 3)
      await Promise.resolve()
      assert.equal(seeks.length, ++calls)
    },
  })
  assert.equal(calls, 120)
})

test('orbit capture stops as soon as enough views are accepted', async (t) => {
  const { seeks } = decoder(t, 15)
  await sampleClip(clip, { onFrame: async () => seeks.length === 3 })
  assert.deepEqual(seeks, [0.125, 0.375, 0.625])
})

test('canceling while seeking releases the movie without retaining a frame', async (t) => {
  const { video } = decoder(t, 20)
  const controller = new AbortController()
  video.addEventListener('seeked', () => controller.abort())
  await assert.rejects(sampleClip(clip, { signal: controller.signal, onFrame: assert.fail }), {
    name: 'AbortError',
  })
})

test('a video decoder failure reports the problem and releases the movie', async (t) => {
  const { video } = decoder(t, 20)
  video.error = { code: 4 }
  await assert.rejects(sampleClip(clip, { onFrame: assert.fail }), /could not be decoded/)
})
