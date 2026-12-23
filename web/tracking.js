import { extractFeatures, reconstruct } from 'colmap-wasm'

import { retry } from './freehand.js'
import { canRecover, fitTracked } from './reconstruction.js'
import { candidatePairs, matchingPlan } from './pairs.js'
import { attempts, restoreIndices } from './recovery.js'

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
  return solve(views, frames, matches, evidence, { signal, stage })
}

export async function solve(views, frames, matches, evidence, { signal, stage }, map = reconstruct) {
  if (matches.length < 7) throw Error(retry)
  // Use a different deterministic seed for each attempt. This tests
  // different initial pose hypotheses even when the same pairs survive.
  const seeds = [0, 42, 1]
  let attempt = 0
  let best,
    score = 0
  for (const { indices, pairs } of attempts(views, matches, evidence)) {
    if (signal?.aborted) throw new DOMException('Canceled', 'AbortError')
    const count = indices.length
    const message =
      count < views.length
        ? 'Trying ' + count + ' matching photos'
        : pairs === matches
          ? 'Estimating the camera path'
          : 'Checking nearby views'
    stage(message, true)
    try {
      const model = await map(
        indices.map((i) => 'frame-' + i + '.jpg'),
        indices.map((i) => frames[i]),
        pairs,
        { signal, seed: seeds[attempt++] },
      )
      const alignment = restoreIndices(model, indices, views.length)
      const { camera, images } = alignment
      const { chosen, gap, usableIndices } = fitTracked(views, { camera, images })
      // Prefer distinct directions covering a broad arc over large runs
      // of near-identical photos. Keep a usable result even if a later
      // retry fails or an entire height is missing.
      const quality = (360 - gap) * chosen.length
      if (quality > score) {
        best = alignment
        score = quality
      }
      if (gap <= 110 && usableIndices.length >= 0.7 * count) break
    } catch (error) {
      if (signal?.aborted || error.name === 'AbortError') throw error
      if (!canRecover(error)) {
        if (best) return best
        throw error
      }
    }
  }
  if (!best) throw Error(retry)
  return best
}
