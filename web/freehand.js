import { Matrix3, Vector3 } from 'three'
import { largestGap } from './scan.js'

export const retry =
  'Too few overlapping views from different sides. Add more angles around the subject and include still background details.'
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
  // A clipped box points away from the true center and understates the span.
  if (
    right <= left ||
    bottom <= top ||
    left === 0 ||
    top === 0 ||
    right === width - 1 ||
    bottom === height - 1
  )
    return null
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

function offset(point, { center, ray, span }, focal, v) {
  v.subVectors(point, center)
  const d = v.dot(ray)
  if (d <= 0) return Infinity
  return (v.addScaledVector(ray, -d).length() * focal) / (d * span)
}

// One badly misplaced camera can pull a least-squares intersection away
// from every good silhouette. When that happens, try intersections of
// well-separated rays. Prefer centers supported by many small residuals.
function fitSubject(rays, focal) {
  if (rays.length < 8) throw Error(retry)
  const scratch = new Vector3()
  let focus = aim(rays)
  function score(point) {
    let support = 0
    for (const r of rays) {
      const error = offset(point, r, focal, scratch) / 0.26
      if (error < 1) support += 1 - error * error
    }
    return support
  }
  if (rays.some((r) => offset(focus, r, focal, scratch) > 0.26)) {
    let best = score(focus)
    for (let i = 0; i < rays.length; i++) {
      for (let j = 0; j < i; j++) {
        if (Math.abs(rays[i].ray.dot(rays[j].ray)) > 0.95) continue
        const point = aim([rays[i], rays[j]])
        const support = score(point)
        if (support > best) {
          best = support
          focus = point
        }
      }
    }
  }

  // Distance compensates for changes in magnification while walking.
  // Reject gross scale errors, allowing for a changing apparent profile.
  const span = (r) => (r.center.distanceTo(focus) * r.span) / focal
  let usable
  for (const limit of [0.34, 0.26]) {
    const aligned = rays.filter((r) => offset(focus, r, focal, scratch) <= limit)
    if (aligned.length < 8) throw Error(retry)
    const scale = median(aligned.map(span))
    usable = aligned.filter((r) => span(r) >= scale / 2 && span(r) <= 2 * scale)
    if (usable.length < 8) throw Error(retry)
    focus = aim(usable)
  }
  return { usable, focus, unit: median(usable.map(span)) / 75 }
}

// Sample directions on the sphere. Two passes through the same azimuth
// can constrain opposite sides of a petal. At steep elevations neighboring
// headings, on the other hand, are almost the same photograph.
function spacedViews(poses, directions) {
  const elevations = poses.map((p) => p.elevation)
  const budget = Math.max(...elevations) - Math.min(...elevations) >= 16 ? 44 : 28
  const nearest = new Float64Array(poses.length).fill(-1)
  // Seed with the most level camera, even if the user started at the top.
  const level = elevations.map(Math.abs)
  let next = level.indexOf(Math.min(...level))
  const chosen = []
  while (chosen.length < budget) {
    chosen.push(poses[next])
    const direction = directions[next]
    let best = Math.cos((5 * Math.PI) / 180)
    next = -1
    for (let i = 0; i < poses.length; i++) {
      // A larger dot product means a smaller angle to a chosen view.
      nearest[i] = Math.max(nearest[i], direction.dot(directions[i]))
      if (nearest[i] < best) {
        best = nearest[i]
        next = i
      }
    }
    if (next < 0) break
  }
  return chosen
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
  for (const [i, image] of images.entries()) {
    if (!image?.registered) continue
    const { R, t } = image
    if (R?.length !== 9 || t?.length !== 3 || !R.every(Number.isFinite) || !t.every(Number.isFinite)) continue
    const box = bounds(views[i])
    if (!box) continue
    const inverse = new Matrix3().fromArray(R) // row-major array read as column-major = R transpose
    if (Math.abs(inverse.determinant() - 1) > 0.01) continue
    const center = new Vector3(...t).negate().applyMatrix3(inverse)
    const ray = new Vector3(box.u - cx, box.v - cy, focal).applyMatrix3(inverse).normalize()
    rays.push({ i, center, ray, span: box.span, R, t })
  }
  const { usable, focus, unit } = fitSubject(rays, focal)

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
  // A near-vertical first view has no reliable horizontal heading.
  const reference = usable.find(
    ({ center }) => Math.abs(center.clone().sub(focus).normalize().dot(up)) < 0.98,
  )
  if (!reference) throw Error(retry)
  const x = up.clone().cross(reference.center.clone().sub(focus)).normalize()
  const y = up.clone().cross(x)
  const cols = [x, y, up].map((v) => v.clone().multiplyScalar(unit))
  const origin = focus.clone().addScaledVector(cols[2], -55)
  const directions = []
  const poses = usable.map(({ i, R, t, center }) => {
    function row(j) {
      const r = new Vector3().fromArray(R, 3 * j)
      return [...cols.map((c) => c.dot(r)), r.dot(origin) + t[j]]
    }
    const depth = row(2)
    const u = row(0).map((v, k) => v * focal + cx * depth[k])
    const v = row(1).map((v, k) => v * focal + cy * depth[k])
    const d = center.clone().sub(focus).normalize()
    directions.push(d)
    const azimuth = (Math.atan2(d.dot(y), d.dot(x)) * 180) / Math.PI
    const elevation = (Math.atan2(d.dot(up), Math.hypot(d.dot(x), d.dot(y))) * 180) / Math.PI
    return { i, P: [...u, ...v, ...depth], azimuth, elevation }
  })
  function local(point) {
    const delta = point.clone().sub(origin)
    return cols.map((c) => delta.dot(c) / (unit * unit))
  }
  const cameras = new Map(poses.map(({ i, P }, k) => [i, { P, center: local(usable[k].center) }]))
  const chosen = spacedViews(poses, directions)
  const { gap } = largestGap(chosen)
  // A partial orbit can still constrain the shape if the cameras span at
  // least a semicircle. Report the gap so the user can judge the result.
  if (chosen.length < 8 || gap > 180 + 1e-6) throw Error(retry)
  const surface = [],
    underside = []
  // Points seen from high and low perspectives can trim opposite faces.
  // Exclude scenery, grazing observations and ambiguous edge features.
  for (const { xyz, track, error } of points) {
    if (track.length < 3 || error > 1.5) continue
    const [x, y, z] = local(new Vector3(...xyz))
    const radius = Math.hypot(x, y)
    if (radius > 52 || z < 2 || z > 108) continue
    let hits = 0,
      above = 0,
      below = 0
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
      const lateral = Math.hypot(a - x, b - y)
      // The interior of a cupped bloom is most visible across the far rim.
      // Its underside slopes toward the lens on the near side. Keep those
      // observations when the camera is below the point and below the bloom.
      const nearRim = radius >= 13 && x * a + y * b >= 0
      if (c > 55 && c - z > (nearRim ? 1 : 0.2) * lateral) above++
      if (c < 55 && z - c > 0.2 * lateral) below++
    }
    if (hits < 3 || (above >= 2 && below >= 2)) continue
    if (z >= 30 && above >= 2) surface.push(x, y, z)
    if (z <= 80 && below >= 2) underside.push(x, y, z)
  }
  return {
    chosen,
    poses,
    usableIndices: usable.map((r) => r.i),
    gap,
    surface: Float32Array.from(surface),
    underside: Float32Array.from(underside),
  }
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
