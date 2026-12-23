import { extractFeatures, reconstruct } from 'colmap-wasm'

import { retry, locate } from './freehand.js'
import { candidatePairs, coversPasses, matchingPlan } from './pairs.js'

// Bound the quadratic descriptor comparison on phones. Prefer features
// spanning several pixels over fine noise when a frame is highly textured.
function limitFeatures(frame, limit) {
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
    throw Error('Use the same aspect ratio and orientation for every view.')
  }
  const { multiple, probes, featureLimit } = matchingPlan(views)
  function failedAlignment() {
    if (!multiple) throw Error(retry)
    const error = Error(
      'Could not align all passes. Keep the same lens, include still details and move gradually between heights.',
    )
    error.code = 'PASS_ALIGNMENT'
    throw error
  }
  const files = views.map((v, i) => ({ name: 'frame-' + i + '.jpg', data: v.blob }))
  stage('Finding details in each photo')
  // Trim each batch before opening more photos to bound peak mobile memory.
  const frames = []
  for (let start = 0; start < files.length; start += 48) {
    const batch = await extractFeatures(files.slice(start, start + 48), {
      workers: 1,
      signal,
      onProgress: (done) => progress(start + done, files.length),
    })
    for (const frame of batch) frames.push(limitFeatures(frame, featureLimit))
  }
  let evidence = []
  if (probes.length) {
    stage('Finding overlap between passes')
    const small = frames.map((f) => limitFeatures({ ...f }, 512).descriptors.slice())
    evidence = await work(
      { descriptors: small, pairs: probes },
      small.map((d) => d.buffer),
    )
  }
  const descriptors = frames.map((f) => f.descriptors)
  stage(multiple ? 'Matching views across heights' : 'Matching nearby views')
  const matches = await work(
    { descriptors, pairs: candidatePairs(views, evidence) },
    descriptors.map((d) => d.buffer),
  )
  if (matches.length < 8) failedAlignment()
  stage('Estimating the camera path', true)
  const names = files.map((f) => f.name)
  // Narrow the within-pass window on retries, without dropping the links
  // between different heights. Reuse the original SIFT matches.
  for (const window of [5, 4, 3]) {
    let subset = matches
    if (window < 5) {
      stage('Checking camera alignment', true)
      const keys = new Set(candidatePairs(views, evidence, window).map(({ a, b }) => a * views.length + b))
      subset = matches.filter(({ a, b }) => keys.has(a * views.length + b))
    }
    try {
      const { camera, images, points } = await reconstruct(names, frames, subset, { signal, seed: 0 })
      const { chosen } = locate(views, { camera, images })
      if (multiple && !coversPasses(views, images, chosen)) continue
      return { camera, images, points }
    } catch (error) {
      if (error.message !== retry && !error.message.startsWith('COLMAP:')) throw error
    }
  }
  failedAlignment()
}
