import { detectMat, markers } from './mat.js'
import { segment } from './mask.js'
import { largestGap } from './scan.js'

// Keep about 16–20 distinct views in a slow lap. Compare with *all* accepted
// angles, including shots from before a pause or a previous recording.
export function distance(a, b) {
  return Math.abs(((a - b + 540) % 360) - 180)
}

export function completeOrbit(views) {
  return views.length >= 12 && largestGap(views).gap <= 34
}

export function poseHint(pose, angles) {
  if (pose.elevation < 15) return 'Raise the phone a little.'
  if (pose.elevation > 68) return 'Lower the phone to see the side of the object.'
  if (pose.sharpness < 0.138 || pose.error > 2) return 'Move more slowly and keep the markers in focus.'
  if (angles.some((a) => distance(a, pose.azimuth) < 17))
    return 'Angle covered. Keep moving around the object.'
}

export function scanFrame(image, angles) {
  let pose
  try {
    pose = detectMat(image)
  } catch (error) {
    // Losing the paper for a moment is normal. Continue sampling.
    return { hint: error.message }
  }
  const { azimuth } = pose
  const hint = poseHint(pose, angles)
  if (hint) return { hint, azimuth }

  const { width, height } = image
  const mask = segment(image, pose.P, markers)
  let area = 0
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i]) continue
    if (i < 2 * width || i >= (height - 2) * width || i % width < 2 || i % width >= width - 2)
      return { hint: 'Step back to fit the whole object in the frame.', azimuth }
    area++
  }
  if (area < width * height * 0.00025)
    return { hint: 'Center the object and use a contrasting background.', azimuth }
  return { azimuth, view: { ...pose, mask, width, height } }
}
