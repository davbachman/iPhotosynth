// Angles in degrees. X and Y are horizontal, Z is up. The camera's optical
// axis points from the phone to the subject, opposite the device's +Z.
const rad = Math.PI / 180
const wrap = (a) => a - 360 * Math.floor((a + 180) / 360)
export const liveTicks = 36
const step = 360 / liveTicks
export const sector = (azimuth) => (Math.round(wrap(azimuth) / step) + liveTicks) % liveTicks

// W3C intrinsic Z-X'-Y'' rotation. The third column points toward the
// photographer. The bottom row gives the vertical component of each device
// axis. Positive roll means the screen's right edge is higher than the left.
export function orientationPose(event, screenAngle = 0) {
  const { alpha, beta, gamma } = event || {}
  if (![alpha, beta, gamma, screenAngle].every(Number.isFinite)) return null
  const a = alpha * rad,
    b = beta * rad,
    g = gamma * rad
  const cb = Math.cos(b),
    sb = Math.sin(b),
    cg = Math.cos(g),
    sg = Math.sin(g)
  const x = Math.cos(a) * sg + Math.sin(a) * sb * cg
  const y = Math.sin(a) * sg - Math.cos(a) * sb * cg
  const horizontal = Math.hypot(x, y)
  // With the lens pointing vertically a small tilt can flip the heading.
  if (horizontal < 0.07) return null
  return {
    azimuth: Math.atan2(y, x) / rad,
    elevation: Math.atan2(cb * cg, horizontal) / rad,
    roll: wrap(Math.atan2(-cb * sg, sb) / rad - screenAngle),
  }
}

// A fast, approximate perspective projection for live feedback only.
// Fit the visual center and magnification of the subject independently in
// each frame. COLMAP estimates the real poses from the images after capture.
export function estimateFrame({ width, height, mask }, pose) {
  if (!pose || ![pose.azimuth, pose.elevation, pose.roll ?? 0].every(Number.isFinite))
    return { hint: 'Aim at the side of the subject.' }
  let left = width,
    right = -1,
    top = height,
    bottom = -1,
    area = 0
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i]) continue
    const x = i % width,
      y = Math.floor(i / width)
    left = Math.min(left, x)
    right = Math.max(right, x)
    top = Math.min(top, y)
    bottom = Math.max(bottom, y)
    area++
  }
  const span = Math.max(right - left + 1, bottom - top + 1)
  if (area < 0.005 * width * height || span < 0.16 * Math.min(width, height))
    return { hint: 'Move closer and center the subject.' }
  if (left <= 1 || top <= 1 || right >= width - 2 || bottom >= height - 2)
    return { hint: 'Step back to keep the whole subject in view.' }
  const u = (left + right) / 2,
    v = (top + bottom) / 2
  if (Math.abs(u / width - 0.5) > 0.24 || Math.abs(v / height - 0.5) > 0.24)
    return { hint: 'Move the subject to the center of the frame.' }

  const { azimuth, elevation, roll = 0 } = pose
  const a = azimuth * rad,
    e = elevation * rad,
    r = roll * rad
  const ca = Math.cos(a),
    sa = Math.sin(a),
    ce = Math.cos(e),
    se = Math.sin(e)
  const rightAxis = [-sa, ca, 0]
  const downAxis = [ca * se, sa * se, -ce]
  // Center of the live carving grid is (0,0,55). Aim to occupy 75 of its
  // 110 units, leaving room for changing silhouettes and imperfect masks.
  const f = Math.max(width, height)
  const distance = (f * 75) / span
  const depth = [-ca * ce, -sa * ce, -se, distance + 55 * se]
  function projection(h, d, center) {
    const row = rightAxis.map((v, i) => f * (h * v + d * downAxis[i]))
    row.push(-55 * row[2])
    return row.map((v, i) => v + center * depth[i])
  }
  const horizontal = projection(Math.cos(r), -Math.sin(r), u)
  const vertical = projection(Math.sin(r), Math.cos(r), v)
  return { P: [...horizontal, ...vertical, ...depth], azimuth, elevation, roll }
}

// A target is an azimuth in the same frame as the phone, not a pixel
// coordinate. While facing the object, increasing azimuth is a step right.
export function guidance(views, current, pass) {
  // Count each tick once. Extra photos taken while changing elevation
  // cannot close a neighboring gap or complete a lap.
  const ticks = new Set(
    views
      .map((v) => v.azimuth)
      .filter(Number.isFinite)
      .map(sector),
  )
  const angles = [...ticks].map((i) => wrap(i * step)).sort((a, b) => a - b)
  if (!angles.length)
    return { ticks, hint: 'Circle slowly to match overlapping views.', complete: false, target: null }
  let gap = 0,
    target = null
  for (let i = 0; i < angles.length; i++) {
    const span = (angles[i + 1] ?? angles[0] + 360) - angles[i]
    if (span > gap) {
      gap = span
      target = wrap(angles[i] + Math.round(gap / (2 * step)) * step)
    }
  }
  if (ticks.size === liveTicks) {
    const elevated = views.filter((v) => v.elevation >= 42).length
    const hint =
      elevated < 3
        ? 'Lap covered. Raise the phone for top views or tap Done.'
        : 'Lap covered. Tap Done to review.'
    return { ticks, hint, complete: true, target: null }
  }
  const delta = wrap(target - current?.azimuth)
  let hint
  if (pass === undefined && current?.elevation > 68) hint = 'Lower the phone to capture the sides.'
  else if (pass === undefined && current?.elevation < 6) hint = 'Raise the phone a little and aim down.'
  else if (angles.length === 1 || !Number.isFinite(delta))
    hint = 'Circle slowly, keeping the subject centered.'
  else if (sector(current.azimuth) === sector(target)) hint = 'Hold steady to fill this gap.'
  else hint = 'Move ' + (delta > 0 ? 'right' : 'left') + ' around the subject toward the gap.'
  return { ticks, hint, complete: false, target }
}
