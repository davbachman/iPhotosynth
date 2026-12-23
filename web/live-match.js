import { matchPair } from './sift.js'

// Small motions between adjacent frames let us use upright descriptors
// at one scale. Save only the strongest separated corners on the subject.
const limit = 320

export function liveFeatures({ width: w, height: h, data }, mask) {
  const gray = new Uint8Array(w * h)
  const dx = new Int16Array(gray.length)
  const dy = new Int16Array(gray.length)
  let left = w,
    right = 0,
    top = h,
    bottom = 0
  for (let i = 0; i < gray.length; i++) {
    gray[i] = (data[4 * i] + 2 * data[4 * i + 1] + data[4 * i + 2]) >> 2
    if (!mask[i]) continue
    const x = i % w,
      y = (i / w) | 0
    left = Math.min(left, x)
    right = Math.max(right, x)
    top = Math.min(top, y)
    bottom = Math.max(bottom, y)
  }
  const span = Math.max(0, right - left, bottom - top)
  // Exclude even gradients crossing the silhouette. A sharp outline or
  // matching background alone cannot confirm a change of viewpoint.
  for (let i = w + 1; i < gray.length - w - 1; i++) {
    if (!(mask[i] && mask[i - 1] && mask[i + 1] && mask[i - w] && mask[i + w])) continue
    dx[i] = gray[i + 1] - gray[i - 1]
    dy[i] = gray[i + w] - gray[i - w]
  }

  // A corner has significant gradients in two independent directions.
  const score = new Float32Array(gray.length)
  for (let y = Math.max(top, 10); y <= Math.min(bottom, h - 11); y++) {
    for (let x = Math.max(left, 10); x <= Math.min(right, w - 11); x++) {
      const i = y * w + x
      if (!mask[i]) continue
      let xx = 0,
        xy = 0,
        yy = 0
      for (let row = i - w; row <= i + w; row += w)
        for (let k = row - 1; k <= row + 1; k++) {
          xx += dx[k] * dx[k]
          xy += dx[k] * dy[k]
          yy += dy[k] * dy[k]
        }
      score[i] = (xx * yy - xy * xy) / (xx + yy + 1)
    }
  }
  const corners = []
  for (let i = 0; i < score.length; i++) {
    const q = score[i]
    if (q > 120 && q >= score[i - 1] && q > score[i + 1] && q >= score[i - w] && q > score[i + w])
      corners.push(i)
  }
  corners.sort((a, b) => score[b] - score[a])
  const x = [],
    y = [],
    descriptors = new Uint8Array(128 * limit)
  for (const i of corners) {
    if (!score[i]) continue
    describe(dx, dy, w, i, descriptors.subarray(x.length * 128, (x.length + 1) * 128))
    x.push(i % w)
    y.push((i / w) | 0)
    if (x.length === limit) break
    for (let k = i - 3 * w; k <= i + 3 * w; k += w) score.fill(0, k - 3, k + 4)
  }
  return {
    x: Uint16Array.from(x),
    y: Uint16Array.from(y),
    descriptors: descriptors.slice(0, x.length * 128),
    span,
  }
}

// 4 × 4 spatial cells, 8 gradient directions per cell. Interpolate between
// neighboring cells and apply a square root to limit high-contrast edges.
function describe(dx, dy, w, i, out) {
  const bins = new Float32Array(128)
  let sum = 0
  for (let y = -8; y <= 8; y++)
    for (let x = -8; x <= 8; x++) {
      const k = i + y * w + x
      const strength = Math.sqrt(dx[k] * dx[k] + dy[k] * dy[k])
      if (!strength) continue
      const bin = Math.round((Math.atan2(dy[k], dx[k]) * 4) / Math.PI) & 7
      const u = x / 4 + 1.5,
        v = y / 4 + 1.5
      for (let r = Math.floor(v); r < v + 1; r++)
        for (let c = Math.floor(u); c < u + 1; c++) {
          if (r < 0 || c < 0 || r > 3 || c > 3) continue
          const amount = strength * (1 - Math.abs(u - c)) * (1 - Math.abs(v - r))
          bins[(r * 4 + c) * 8 + bin] += amount
          sum += amount
        }
    }
  for (let j = 0; j < 128; j++) out[j] = Math.min(255, Math.round(512 * Math.sqrt(bins[j] / sum)))
}

export function verifyPair(a, b) {
  const { ia, ib } = matchPair(a.descriptors, b.descriptors)
  const n = ia.length
  if (n < 7) return false
  // A stale frame can match perfectly, even after a change of exposure.
  const pairs = Array.from(ia, (k, i) => ({ x: a.x[k], y: a.y[k], u: b.x[ib[i]], v: b.y[ib[i]] }))
  if (pairs.filter(({ x, y, u, v }) => (x - u) ** 2 + (y - v) ** 2 > 4).length < n / 2) return false

  // Fit a local similarity transform using up to 32 well-matched points.
  // Require agreement over an area of the subject and allow small residuals
  // for depth differences between neighboring views.
  const step = Math.ceil(n / 32)
  const span = Math.max(a.span, b.span)
  for (let i = 0; i < n; i += step) {
    const { x, y, u, v } = pairs[i]
    for (let j = i + step; j < n; j += step) {
      const dx = pairs[j].x - x,
        dy = pairs[j].y - y,
        du = pairs[j].u - u,
        dv = pairs[j].v - v
      const length2 = dx * dx + dy * dy
      if (length2 < (span * 0.17) ** 2) continue
      const c = (du * dx + dv * dy) / length2,
        s = (dv * dx - du * dy) / length2
      if (Math.abs(s) > 0.5 || c < 0.6 || c > 1.5) continue
      let aligned = 0,
        area = 0
      for (const p of pairs) {
        const rx = p.x - x,
          ry = p.y - y
        const ex = u + c * rx - s * ry - p.u,
          ey = v + s * rx + c * ry - p.v
        if (ex * ex + ey * ey > (span * 0.024) ** 2) continue
        aligned++
        area = Math.max(area, Math.abs(dx * ry - dy * rx))
      }
      if (aligned >= Math.max(7, n * 0.3) && area > 0.025 * span * Math.sqrt(length2)) return true
    }
  }
  return false
}
