// The visual hull fills openings invisible in the outlines. Trim a column
// from its observed side only where several nearby measurements agree.
// For the underside, reflect both voxel and sample Z into the same frame.
// This avoids allocating a second volume and preserves the opposite face.
function refine(field, { w, h, dx, dz, slice }, samples, below) {
  if (!samples || samples.length < 3 * 30) return false
  const reflect = (z) => (below ? h - 1 - z : z)
  const bottom = new Uint16Array(slice)
  const top = new Uint16Array(slice)
  for (let z = 1; z < h - 1; z++) {
    const base = reflect(z) * slice
    for (let i = 0; i < slice; i++) {
      if (field[i + base] <= 0) continue
      if (!bottom[i]) bottom[i] = z
      top[i] = z
    }
  }
  const weights = new Float32Array(slice)
  const heights = new Float32Array(slice)
  const middle = (w - 1) / 2
  const sigma = 3.6 / dx,
    radius = 3 * sigma
  let supported = 0
  for (let k = 0; k < samples.length; k += 3) {
    const x = samples[k] / dx + middle,
      y = samples[k + 1] / dx + middle,
      z = reflect(samples[k + 2] / dz + 0.5)
    if (x < 0 || y < 0 || x > w - 1 || y > w - 1) continue
    const pos = Math.round(x) + w * Math.round(y)
    if (!top[pos] || z < bottom[pos] + 0.25 * (top[pos] - bottom[pos]) || z > top[pos] + 2 / dz) continue
    supported++
    for (let j = Math.max(1, Math.ceil(y - radius)); j <= Math.min(y + radius, w - 2); j++) {
      for (let i = Math.max(1, Math.ceil(x - radius)); i <= Math.min(w - 2, x + radius); i++) {
        const d2 = ((i - x) ** 2 + (j - y) ** 2) / (sigma * sigma)
        if (d2 > 9) continue
        const weight = Math.exp(-0.5 * d2)
        const at = i + w * j
        weights[at] += weight
        heights[at] += z * weight
      }
    }
  }
  if (supported < 30) return false
  let changed = false
  for (let i = 0; i < slice; i++) {
    const weight = weights[i]
    if (!top[i] || weight < 0.45) continue
    const confidence = Math.min(1, (weight - 0.45) / 2.3)
    const target = Math.max(heights[i] / weight, bottom[i] + 3 / dz, top[i] - 20 / dz)
    const level = top[i] + 0.5 - confidence * (top[i] + 0.5 - target)
    if (level >= top[i] + 0.5) continue
    for (let z = Math.max(1, Math.floor(level) - 3); z <= top[i] + 3 && z < h - 1; z++) {
      const at = i + reflect(z) * slice
      const d = Math.max(-127, Math.round((level - z) * 48))
      if (field[at] > 0 && d <= 0) changed = true
      field[at] = Math.min(field[at], d)
    }
  }
  return changed
}

export function refineTop(field, grid, samples) {
  return refine(field, grid, samples, false)
}

export function refineUnderside(field, grid, samples) {
  return refine(field, grid, samples, true)
}
