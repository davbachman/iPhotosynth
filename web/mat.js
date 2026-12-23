import aruco from 'js-aruco2'
import cv from 'js-aruco2/src/cv.js'

// A 7×7 square contains 5×5 data cells and a one-cell black frame.
// Any two of these tags (including rotations) differ in at least 9 cells.
const codes = [
  0xe5329d, 0x46ccd9, 0x69e34b, 0x5ab61a, 0x15306af, 0x27c237, 0x14e7968, 0x17932e2, 0x115b5b8, 0xdc71d4,
  0x18615ee, 0xc5aea3,
]
aruco.AR.DICTIONARIES.SCAN_MAT = { nBits: 25, codeList: codes, tau: 4 }

// Millimeters. Looking at the printout, +X is right, +Y is up, +Z is out.
export const markers = []
for (const y of [75, 25, -25, -75]) {
  for (const x of [-75, -25, 25, 75]) {
    if (Math.max(Math.abs(x), Math.abs(y)) < 75) continue
    const id = markers.length
    markers.push({ id, x, y, size: 30, bits: codes[id].toString(2).padStart(25, '0') })
  }
}

export function matSVG() {
  let svg = '<svg xmlns="http://www.w3.org/2000/svg" width="190mm" height="190mm" viewBox="0 0 190 190">'
  svg += '<rect width="190" height="190" fill="white"/>'
  for (const { x, y, size, bits } of markers) {
    svg += `<g transform="translate(${95 + x - size / 2} ${95 - y - size / 2}) scale(${size / 7})">`
    svg += '<rect width="7" height="7" fill="black"/>'
    for (let i = 0; i < bits.length; i++) {
      if (bits[i] === '1') {
        svg += `<rect x="${1 + (i % 5)}" y="${1 + Math.floor(i / 5)}" width="1" height="1" fill="white"/>`
      }
    }
    svg += '</g>'
  }
  return svg + '</svg>'
}

// The contour detector returns integer corners that sit just inside the tag.
// Fit each border to the black-to-white gradient along its outward normal,
// then intersect successive lines. This keeps foreshortened tags accurate.
function refineCorners({ data, width, height }, corners, sharpness) {
  function sample(x, y) {
    if (x < 0 || y < 0 || x >= width - 1 || y >= height - 1) return NaN
    const i = Math.floor(x) + Math.floor(y) * width
    x %= 1
    y %= 1
    return (
      (1 - y) * ((1 - x) * data[i] + x * data[i + 1]) +
      y * ((1 - x) * data[i + width] + x * data[i + width + 1])
    )
  }
  const edges = corners.map(({ x, y }, i) => {
    const end = corners[(i + 1) % 4]
    const dx = end.x - x,
      dy = end.y - y,
      length = Math.hypot(dx, dy)
    const nx = dy / length,
      ny = -dx / length
    const rows = []
    for (let k = 2; k <= 18; k++) {
      const px = x + (dx * k) / 20,
        py = y + (dy * k) / 20
      let last = sample(px - 2 * nx, py - 2 * ny)
      let sum = 0,
        peak = 0,
        moment = 0
      for (let s = -1.5; s <= 3; s += 0.5) {
        const next = sample(px + nx * s, py + ny * s)
        const gradient = Math.max(0, next - last)
        peak = Math.max(gradient, peak)
        sum += gradient
        moment += (s - 0.25) * gradient
        last = next
      }
      if (sum > 45) {
        rows.push([1, k / 20, moment / sum])
        // A crisp marker concentrates the intensity change in a short interval.
        // Normalize for exposure so black ink in shade still works.
        sharpness.push(peak / sum)
      }
    }
    const [offset, tilt] = rows.length >= 5 ? leastSquares(rows) : [0, 0]
    const a = nx - (tilt * dx) / (length * length),
      b = ny - (tilt * dy) / (length * length)
    return [a, b, a * x + b * y + offset]
  })
  return corners.map((corner, i) => {
    const [a, b, c] = edges[i],
      [d, e, f] = edges[(i + 3) % 4]
    const det = a * e - b * d
    const x = (c * e - b * f) / det,
      y = (a * f - c * d) / det
    return Math.hypot(x - corner.x, y - corner.y) < 5 ? { x, y } : corner
  })
}

// For the small least-squares systems here (2 or 8 columns), form the
// normal equations and solve with partial pivoting. Last column is the RHS.
function leastSquares(rows) {
  const n = rows[0].length - 1
  const m = Array.from({ length: n }, () => new Float64Array(n + 1))
  for (const row of rows) {
    for (let i = 0; i < n; i++) {
      for (let j = 0; j <= n; j++) m[i][j] += row[i] * row[j]
    }
  }
  for (let i = 0; i < n; i++) {
    let pivot = i
    for (let j = i + 1; j < n; j++) {
      if (Math.abs(m[j][i]) > Math.abs(m[pivot][i])) pivot = j
    }
    ;[m[pivot], m[i]] = [m[i], m[pivot]]
    const diagonal = m[i][i]
    if (Math.abs(diagonal) < 1e-10) return null
    for (let k = i; k <= n; k++) m[i][k] /= diagonal
    for (let j = 0; j < n; j++) {
      if (j === i) continue
      const factor = m[j][i]
      for (let k = i; k <= n; k++) m[j][k] -= factor * m[i][k]
    }
  }
  return m.map((row) => row[n])
}

function homography(groups) {
  const rows = []
  for (const { points } of groups) {
    for (const [x, y, u, v] of points) {
      rows.push([x, y, 1, 0, 0, 0, -u * x, -u * y, u], [0, 0, 0, x, y, 1, -v * x, -v * y, v])
    }
  }
  return leastSquares(rows)
}

// Test two-tag hypotheses, keeping whole tags in consensus. A misread tag
// should never get a vote just because one of its corners happens to fit.
function consensus(groups, threshold) {
  let best = [],
    cost = Infinity
  for (let i = 0; i < groups.length; i++) {
    for (let j = i + 1; j < groups.length; j++) {
      const H = homography([groups[i], groups[j]])
      if (!H) continue
      const current = []
      let error = 0
      for (const group of groups) {
        let sum = 0
        for (const [x, y, u, v] of group.points) {
          const w = H[6] * x + H[7] * y + 1
          sum += ((H[0] * x + H[1] * y + H[2]) / w - u) ** 2 + ((H[3] * x + H[4] * y + H[5]) / w - v) ** 2
        }
        if (sum < 4 * threshold ** 2) {
          current.push(group)
          error += sum
        }
      }
      if (current.length > best.length || (current.length === best.length && error < cost)) {
        best = current
        cost = error
      }
    }
  }
  return best
}

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const unit = (a) => a.map((x) => x / Math.hypot(...a))

function camera(H, cx, cy) {
  // Centered H = diag(f,f,1) [Rx Ry t] / tz. Rotation columns Rx and
  // Ry have equal length and zero dot product, giving two equations in f².
  const [a, b, c, d, e, g, h, k] = H
  const u = h * h - k * k,
    v = 2 * h * k
  const f2 = -(u * (a * a + d * d - b * b - e * e) + 2 * v * (a * b + d * e)) / (u * u + v * v)
  const side = 2 * Math.max(cx, cy)
  // Near a straight-down view the plane cannot determine a focal length.
  const f = f2 > (0.4 * side) ** 2 && f2 < (3 * side) ** 2 ? Math.sqrt(f2) : 0.8 * side
  const U = [a, d, f * h],
    V = [b, e, f * k]
  const scale = 2 / (Math.hypot(...U) + Math.hypot(...V))
  const X = unit(U)
  const Y = unit(V.map((y, i) => y - dot(V, X) * X[i]))
  const Z = [X[1] * Y[2] - X[2] * Y[1], X[2] * Y[0] - X[0] * Y[2], X[0] * Y[1] - X[1] * Y[0]]
  const T = [c * scale, g * scale, f * scale]
  const columns = [X, Y, Z, T]
  const P = [
    ...columns.map((q) => f * q[0] + cx * q[2]),
    ...columns.map((q) => f * q[1] + cy * q[2]),
    ...columns.map((q) => q[2]),
  ]
  const [x, y, z] = [X, Y, Z].map((axis) => -dot(axis, T))
  const azimuth = (Math.atan2(y, x) * 180) / Math.PI
  const elevation = (Math.atan2(z, Math.hypot(x, y)) * 180) / Math.PI
  return { P, azimuth, elevation }
}

export function detectMat(image) {
  const { width, height } = image
  // The mask and distance transform index pixel centers starting at (0,0).
  const cx = (width - 1) / 2,
    cy = (height - 1) / 2
  const detector = new aruco.AR.Detector({ dictionaryName: 'SCAN_MAT' })
  detector.grey.data = new Uint8Array(width * height)
  detector.thres.data = new Uint8Array(width * height)
  detector.binary = new Int32Array((width + 2) * (height + 2))
  // The library defaults use a narrow threshold window. A wider one
  // preserves the outside edges on lightly blurred, noisy phone photos.
  cv.CV.grayscale(image, detector.grey)
  cv.CV.adaptiveThreshold(detector.grey, detector.thres, 5, 15)
  const contours = cv.CV.findContours(detector.thres, detector.binary)
  const quads = detector.findCandidates(contours, 40, 0.05, 10)
  const candidates = detector.notTooNear(detector.clockwiseCorners(quads), 10)
  const groups = detector.findMarkers(detector.grey, candidates, 49).map(({ id, corners }) => {
    const { x, y, size } = markers[id]
    const sharpness = []
    const points = refineCorners(detector.grey, corners, sharpness).map((p, i) => [
      x + (i === 0 || i === 3 ? -size / 2 : size / 2),
      y + (i < 2 ? size / 2 : -size / 2),
      p.x - cx,
      p.y - cy,
    ])
    return { id, points, sharpness }
  })
  const tolerance = Math.max(2, 0.003 * Math.max(width, height))
  const inliers = consensus(groups, tolerance)
  const count = new Set(inliers.map((g) => g.id)).size
  if (count < 3)
    throw new Error('Keep at least three full markers in the photo. Move back or raise the camera a little.')
  const H = homography(inliers)
  if (!H) throw new Error('Include more of the mat and keep the sheet flat.')
  const pose = camera(H, cx, cy)
  const { P } = pose
  let squaredError = 0
  for (const { points } of inliers) {
    for (const [x, y, u, v] of points) {
      const z = P[8] * x + P[9] * y + P[11]
      squaredError +=
        ((P[0] * x + P[1] * y + P[3]) / z - u - cx) ** 2 + ((P[4] * x + P[5] * y + P[7]) / z - v - cy) ** 2
    }
  }
  const error = Math.sqrt(squaredError / (4 * inliers.length))
  if (!(error < tolerance && pose.elevation > 0)) {
    throw new Error('The markers look distorted. Flatten the mat and use the 1× lens.')
  }
  const edges = inliers.flatMap((group) => group.sharpness).sort((a, b) => a - b)
  return { ...pose, markers: count, error, sharpness: edges[Math.floor(edges.length / 2)] ?? 0 }
}
