import { distance } from './orbit.js'
import { sector } from './live-geometry.js'

// Angles are from the subject's horizontal plane, positive looking down.
export const heights = ['Side', 'Top', 'Below']
export const perPass = 48
export const maxPasses = heights.length

export function heightBand(elevation, previous) {
  // A few degrees of hysteresis avoid alternating bands on a bumpy lap.
  if (previous === 2 && elevation < -3) return 2
  if (previous === 1 && elevation > 36) return 1
  return elevation <= -7 ? 2 : elevation >= 40 ? 1 : 0
}

// Keep overlapping views as the lens moves between heights. In particular,
// a completed side lap should not suppress photos taken while lifting the phone.
export function similarDirection(v, pose) {
  return (
    Math.abs(v.elevation - pose.elevation) < 12 &&
    (sector(v.azimuth) === sector(pose.azimuth) || distance(v.azimuth, pose.azimuth) < 4)
  )
}

export function newDirection(group, pose) {
  return group.length < perPass && !group.some((v) => similarDirection(v, pose))
}

export function passesOf(views) {
  return [...new Set(views.map((v) => v.pass ?? 0))].sort((a, b) => a - b)
}

export function passName(view) {
  return view.live ? heights[view.pass] : 'Pass ' + (view.pass + 1)
}

export function nextPass(views) {
  const used = passesOf(views)
  return Array.from(heights.keys()).find((pass) => !used.includes(pass))
}
