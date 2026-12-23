import { locate, retry } from './freehand.js'
import { estimateFrame } from './live-geometry.js'
import { passesOf, passName } from './passes.js'
import { previewViews } from './preview.js'
import { largestGap } from './scan.js'

// A background can track even if a petal moved or its outline was lost.
// Project a coarse copy of the reconstruction volume through every mask.
// Reject a view only when it misses most of the widely supported core.
export function conflictingOutlines(views, poses) {
  const n = 20
  const pitch = 110 / n
  const support = new Uint8Array(n ** 3)
  const votes = poses.map(({ i, P }) => {
    const { width, height, mask } = views[i]
    const inside = new Uint8Array(support.length)
    let k = 0
    for (let iz = 0; iz < n; iz++) {
      const z = (iz + 0.5) * pitch
      for (let iy = 0; iy < n; iy++) {
        const y = (iy + 0.5) * pitch - 55
        for (let ix = 0; ix < n; ix++, k++) {
          const x = (ix + 0.5) * pitch - 55
          const t = x * P[8] + y * P[9] + z * P[10] + P[11]
          if (t <= 0) continue
          const u = Math.round((x * P[0] + y * P[1] + z * P[2] + P[3]) / t)
          const v = Math.round((x * P[4] + y * P[5] + z * P[6] + P[7]) / t)
          if (u < 0 || v < 0 || u >= width || v >= height || !mask[v * width + u]) continue
          inside[k] = 1
          support[k]++
        }
      }
    }
    return inside
  })
  const core = []
  for (let i = 0; i < support.length; i++) if (support[i] >= 0.75 * poses.length) core.push(i)
  const conflicts = new Set()
  if (core.length < 8) return conflicts
  for (const [k, mask] of votes.entries()) {
    let hits = 0
    for (const i of core) hits += mask[i]
    if (hits < 0.45 * core.length) conflicts.add(poses[k].i)
  }
  return conflicts
}

export function fitTracked(views, alignment) {
  const initial = locate(views, alignment)
  const conflicts = conflictingOutlines(views, initial.poses)
  if (!conflicts.size) return initial
  // Refit so a nearby photo can replace an excluded representative.
  // Keep the original registration for later outline edits.
  const images = alignment.images.map((img, i) => (conflicts.has(i) ? { registered: false } : img))
  return locate(views, { ...alignment, images })
}

// Only live captures have a second, independent source of directions.
// Never infer camera angles from the order of imported photos or video.
export function fitLive(views) {
  if (!views.length || !views.every((v) => v.live)) return null
  const poses = []
  for (const [i, view] of views.entries()) {
    const pose = estimateFrame(view, view)
    if (pose.P) poses.push({ i, pass: view.pass, ...pose })
  }
  if (poses.length < 8) return null
  const conflicts = conflictingOutlines(views, poses)
  const usable = poses.filter((p) => !conflicts.has(p.i))
  const chosen = previewViews(usable, 48)
  const { gap } = largestGap(chosen)
  if (chosen.length < 8 || gap > 180 + 1e-6) return null
  return { chosen, gap, usableIndices: usable.map((p) => p.i), estimated: true }
}

export function usageReport(views, fit, alignment) {
  const { chosen, usableIndices, estimated, gap } = fit
  const used = new Set(chosen.map((p) => p.i))
  const usable = new Set(usableIndices)
  const unused = []
  let aligned = 0
  const photos = views.map((view, i) => {
    if (used.has(i)) return { status: 'used', note: 'Used to shape the model.' }
    if (!estimated && usable.has(i)) {
      aligned++
      return { status: 'aligned', note: 'Aligned with the scan. Another view supplied the outline.' }
    }
    unused.push(i)
    let reason
    if (!view.mask.some(Boolean)) reason = 'No outline detected. You can edit this photo and rebuild.'
    else if (estimated)
      reason = usable.has(i)
        ? 'A similar view was already included.'
        : 'The outline or phone angle was unreliable.'
    else if (!alignment.images[i]?.registered) reason = 'Could not match this photo to the other views.'
    else reason = 'The subject did not line up with the other outlines. Check this photo or edit its outline.'
    return { status: 'unused', note: 'Unused. ' + reason }
  })
  const passes = passesOf(chosen.map(({ i }) => views[i]))
  const missing = passesOf(views)
    .filter((p) => !passes.includes(p))
    .map((p) => passName(views.find((v) => (v.pass ?? 0) === p)))
  const count = used.size + ' angles' + (passes.length > 1 ? ' across ' + passes.length + ' passes' : '')
  const summary = [
    estimated
      ? 'Approximate model from ' +
        count +
        ' using phone orientation and outlines. Photos could not be aligned reliably.'
      : 'Built from ' + count + '.',
  ]
  if (missing.length) summary.push('No shape data from ' + missing.join(' or ') + '.')
  if (gap > 110) summary.push('A ' + Math.round(gap) + '° gap may leave part of the model inaccurate.')
  return { photos, unused, aligned, used: used.size, summary: summary.join(' ') }
}

export function canRecover(error) {
  return error.message === retry || error.message?.startsWith('COLMAP:') || error.code === 'NO_OVERLAP'
}
