// Share small masks between successive previews without retaining the
// full-size pictures after the scan has been cleared.
const smallMasks = new WeakMap()
function miniature({ width, height, mask, P }) {
  const w = Math.round((144 * width) / Math.max(width, height))
  const h = Math.round((144 * height) / Math.max(width, height))
  let small = smallMasks.get(mask)
  if (!small) {
    small = new Uint8Array(w * h)
    for (let y = 0; y < h; y++) {
      const row = width * Math.floor(((y + 0.5) * height) / h)
      for (let x = 0; x < w; x++) small[y * w + x] = mask[row + Math.floor(((x + 0.5) * width) / w)]
    }
    smallMasks.set(mask, small)
  }
  return {
    width: w,
    height: h,
    mask: small,
    P: P.map((v, i) => (i < 4 ? (v * w) / width : i < 8 ? (v * h) / height : v)),
  }
}

// Keep the first and latest viewpoints from each height as a pass grows.
// Bound the cost of the live mesh independently of the final reconstruction.
export function previewViews(views, budget = 36) {
  const passes = new Map()
  for (const v of views) {
    if (!passes.has(v.pass)) passes.set(v.pass, [])
    passes.get(v.pass).push(v)
  }
  const selected = []
  for (const pass of [...passes.values()].sort((a, b) => a.length - b.length)) {
    const n = Math.min(pass.length, Math.floor((budget - selected.length) / passes.size))
    for (let i = 0; i < n; i++) selected.push(pass[Math.round((i * (pass.length - 1)) / Math.max(1, n - 1))])
    passes.delete(pass[0].pass)
  }
  return selected
}

export function previewMesh(views, work) {
  const small = previewViews(views.filter((v) => v.P && v.mask)).map(miniature)
  return work({
    views: small,
    options: { radius: 55, height: 110, resolution: 36, tolerance: Math.floor(small.length / 9) },
  })
}
