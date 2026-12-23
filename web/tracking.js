import { extractFeatures, reconstruct } from 'colmap-wasm'

import { retry, locate } from './freehand.js'

// Bound the quadratic descriptor comparison on phones. Prefer features
// spanning several pixels over fine noise when a frame is highly textured.
function limitFeatures(frame, limit = 2700) {
  if (frame.count <= limit) return frame
  const { keypoints: kp, count } = frame
  const area = Array.from({ length: count }, (_, i) => {
    const j = i * 6
    return Math.abs(kp[j + 2] * kp[j + 5] - kp[j + 3] * kp[j + 4])
  })
  const chosen = [...area.keys()].sort((a, b) => area[b] - area[a]).slice(0, limit)
  frame.count = limit
  for (const [key, stride] of [
    ['keypoints', 6],
    ['colors', 3],
    ['descriptors', 128],
  ]) {
    const src = frame[key]
    const dst = new src.constructor(limit * stride)
    chosen.forEach((k, i) => dst.set(src.subarray(k * stride, (k + 1) * stride), i * stride))
    frame[key] = dst
  }
  return frame
}

export async function track(views, { signal, work, stage, progress }) {
  const { width, height } = views[0]
  if (views.some((v) => v.width !== width || v.height !== height)) {
    throw Error('Use one video or photos with the same aspect ratio and orientation.')
  }
  const files = views.map((v, i) => ({ name: 'frame-' + i + '.jpg', data: v.blob }))
  stage('Finding details in each photo')
  const frames = await extractFeatures(files, { workers: 1, signal, onProgress: progress })
  const descriptors = frames.map((f) => limitFeatures(f).descriptors)
  stage('Matching nearby views')
  const matches = await work(
    { descriptors },
    descriptors.map((d) => d.buffer),
  )
  if (matches.length < 8) throw Error(retry)
  stage('Estimating the camera path', true)
  const names = files.map((f) => f.name)
  // A weak connection can split the reconstruction. Reuse the extracted
  // features and try a more local set of pairs before asking for a retake.
  const n = frames.length
  for (const [attempt, window] of [5, 4, 3].entries()) {
    if (attempt) stage('Checking camera alignment', true)
    const subset = matches.filter(({ a, b }) => Math.min(b - a, n - b + a) <= window)
    try {
      const { camera, images, points } = await reconstruct(names, frames, subset, { signal, seed: 0 })
      locate(views, { camera, images })
      return { camera, images, points }
    } catch (error) {
      if (error.message !== retry && !error.message.startsWith('COLMAP:')) throw error
    }
  }
  throw Error(retry)
}
