import { markers, detectMat } from './mat.js'
import { segment } from './mask.js'

// A fixed, level camera with clockwise object rotation as seen from above.
// Approximate parallel projection. The user sets the final size after fitting.
export function turntablePose(index, count, size) {
  const a = (2 * Math.PI * index) / count
  const r = size / 132
  return {
    P: [r * Math.cos(a), r * Math.sin(a), 0, size / 2, 0, 0, -r, size / 2 + 55 * r, 0, 0, 0, 1],
    azimuth: (index * 360) / count - 90,
    elevation: 0,
  }
}

export function analyze(image, mode, index, count) {
  const mat = mode === 'mat'
  const pose = mat ? detectMat(image) : turntablePose(index, count, image.width)
  const mask = segment(image, pose.P, mat ? markers : [])
  return { ...pose, mask, width: image.width, height: image.height }
}

export function largestGap(views) {
  const angles = views.map((v) => (v.azimuth + 360) % 360).sort((a, b) => a - b)
  let gap = 0
  for (let i = 0; i < angles.length; i++) {
    const delta = (angles[i + 1] ?? angles[0] + 360) - angles[i]
    if (delta > gap) {
      gap = delta
    }
  }
  return { gap }
}

export function dimensions(positions) {
  const lo = [Infinity, Infinity, Infinity],
    hi = [-Infinity, -Infinity, -Infinity]
  for (let i = 0; i < positions.length; i++) {
    const j = i % 3
    lo[j] = Math.min(lo[j], positions[i])
    hi[j] = Math.max(hi[j], positions[i])
  }
  return hi.map((n, i) => n - lo[i])
}
