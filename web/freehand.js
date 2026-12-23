import { Matrix3, Vector3 } from 'three'
import { largestGap } from './scan.js'

export const retry =
  'Could not track a full lap. Circle slowly in good light. Include still, detailed ground around the subject and keep the same lens.'
const median = (values) => values.sort((a, b) => a - b)[Math.floor(values.length / 2)]

function bounds({ mask, width, height }) {
  let left = width,
    top = height,
    right = -1,
    bottom = -1
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i]) continue
    const x = i % width,
      y = Math.floor(i / width)
    left = Math.min(left, x)
    right = Math.max(right, x)
    top = Math.min(top, y)
    bottom = Math.max(bottom, y)
  }
  if (right <= left || bottom <= top) return null
  return { u: (left + right) / 2, v: (top + bottom) / 2, span: Math.max(right - left, bottom - top) }
}

// Least-squares intersection of the rays through the silhouette centers.
// Each projector removes the unknown distance along that camera's ray.
function aim(rays) {
  const A = new Matrix3().multiplyScalar(0)
  const b = new Vector3()
  for (const { center, ray } of rays) {
    const d = ray.toArray()
    for (let i = 0; i < 9; i++) A.elements[i] += (i % 4 === 0 ? 1 : 0) - d[i % 3] * d[Math.floor(i / 3)]
    b.add(center).addScaledVector(ray, -center.dot(ray))
  }
  if (A.determinant() < 1e-6) throw Error(retry)
  return b.applyMatrix3(A.invert())
}

function offset(point, { center, ray, span }, focal) {
  const v = point.clone().sub(center)
  const d = v.dot(ray)
  if (d <= 0) return Infinity
  return (v.addScaledVector(ray, -d).length() * focal) / (d * span)
}

// Recover the object's position in COLMAP coordinates without using sparse
// ground points as part of the model. The grid has arbitrary units until the
// user enters a measurement. Its middle is (0,0,55), its base is z=0.
export function locate(views, { camera, images, points = [] }) {
  const { width, height, focal } = camera
  const cx = camera.cx - 0.5,
    cy = camera.cy - 0.5
  const f = focal / Math.max(width, height)
  if (!(f > 0.32 && f < 3)) throw Error(retry)
  const rays = []
  for (const [i, { R, t, registered }] of images.entries()) {
    if (!registered) continue
    const box = bounds(views[i])
    if (!box) continue
    const inverse = new Matrix3().fromArray(R) // row-major array read as column-major = R transpose
    const center = new Vector3(...t).negate().applyMatrix3(inverse)
    const ray = new Vector3(box.u - cx, box.v - cy, focal).normalize().applyMatrix3(inverse)
    rays.push({ i, center, ray, span: box.span, R, t })
  }
  if (rays.length < 8) throw Error(retry)
  const estimate = aim(rays)
  const aligned = rays.filter((r) => offset(estimate, r, focal) <= 0.34)
  if (aligned.length < 8) throw Error(retry)
  const focus = aim(aligned)
  const usable = aligned.filter((r) => offset(focus, r, focal) <= 0.26)
  if (usable.length < 8) throw Error(retry)
  const unit = median(usable.map((r) => (r.center.distanceTo(focus) * r.span) / focal)) / 75

  // With the phone upright, its image-right vectors lie in the horizontal
  // plane. Fit the normal, starting from the mean image-up direction.
  const up = new Vector3()
  const rights = []
  for (const { R } of usable) {
    up.sub(new Vector3().fromArray(R, 3))
    rights.push(new Vector3().fromArray(R))
  }
  up.normalize()
  for (let i = 0; i < 12; i++) {
    const change = new Vector3()
    for (const right of rights) change.addScaledVector(right, right.dot(up))
    up.addScaledVector(change, -1 / rights.length).normalize()
  }
  const x = up.clone().cross(usable[0].center.clone().sub(focus)).normalize()
  const y = up.clone().cross(x)
  const cols = [x, y, up].map((v) => v.clone().multiplyScalar(unit))
  const origin = focus.clone().addScaledVector(cols[2], -55)
  const poses = usable.map(({ i, R, t, center }) => {
    function row(j) {
      const r = new Vector3().fromArray(R, 3 * j)
      return [...cols.map((c) => c.dot(r)), r.dot(origin) + t[j]]
    }
    const depth = row(2)
    const u = row(0).map((v, k) => v * focal + cx * depth[k])
    const v = row(1).map((v, k) => v * focal + cy * depth[k])
    const d = center.clone().sub(focus)
    const azimuth = (Math.atan2(d.dot(y), d.dot(x)) * 180) / Math.PI
    return { i, P: [...u, ...v, ...depth], azimuth }
  })
  function local(point) {
    const delta = point.clone().sub(origin)
    return cols.map((c) => delta.dot(c) / (unit * unit))
  }
  const cameras = new Map(poses.map(({ i, P }, k) => [i, { P, center: local(usable[k].center) }]))
  if (largestGap(poses).gap > 110) throw Error(retry)

  // Avoid giving extra votes to views taken while the photographer paused.
  const chosen = [poses.shift()]
  while (chosen.length < 28 && poses.length) {
    const gaps = poses.map((p) =>
      Math.min(
        ...chosen.map((q) => {
          const a = Math.abs(p.azimuth - q.azimuth)
          return Math.min(a, 360 - a)
        }),
      ),
    )
    const gap = Math.max(...gaps)
    if (gap < 5) break
    chosen.push(...poses.splice(gaps.indexOf(gap), 1))
  }
  if (chosen.length < 8 || largestGap(chosen).gap > 110) throw Error(retry)
  const surface = []
  // An elevated camera seeing across the center can observe the inside of
  // an opening. Ignore silhouettes, the near-facing wall and scenery.
  for (const { xyz, track, error } of points) {
    if (track.length < 3 || error > 1.5) continue
    const [x, y, z] = local(new Vector3(...xyz))
    const radius = Math.hypot(x, y)
    if (radius > 52 || z < 30 || z > 108) continue
    let hits = 0,
      above = 0
    for (const [i] of track) {
      const camera = cameras.get(i)
      if (!camera) continue
      const {
        P,
        center: [a, b, c],
      } = camera
      const depth = x * P[8] + y * P[9] + z * P[10] + P[11]
      const u = Math.round((x * P[0] + y * P[1] + z * P[2] + P[3]) / depth)
      const v = Math.round((x * P[4] + y * P[5] + z * P[6] + P[7]) / depth)
      if (depth <= 0 || u < 1 || u >= width - 1 || v < 1 || v >= height - 1 || !views[i].mask[u + width * v])
        continue
      hits++
      if (c - z > 0.2 * Math.hypot(a - x, b - y) && (radius < 13 || x * a + y * b < 0)) above++
    }
    if (hits >= 3 && above >= 2) surface.push(x, y, z)
  }
  return { chosen, surface: Float32Array.from(surface) }
}

// Maximum horizontal span independent of the starting angle of the lap.
// Sample directions at 2° intervals (relative error below 0.016%).
export function diameter(positions) {
  let result = 0
  for (let i = 0; i < 90; i++) {
    const angle = (i * Math.PI) / 90
    const x = Math.cos(angle),
      y = Math.sin(angle)
    let min = Infinity,
      max = -Infinity
    for (let k = 0; k < positions.length; k += 3) {
      const a = positions[k] * x + positions[k + 1] * y
      min = Math.min(min, a)
      max = Math.max(max, a)
    }
    result = Math.max(result, max - min)
  }
  return result
}
