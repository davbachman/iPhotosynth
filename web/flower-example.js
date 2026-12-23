// The same garden is seen from every angle. All detail, down to the
// freckles on a petal, stays fixed in world coordinates between views.
const tau = 2 * Math.PI
const side = 640
const { cos, sin, pow, sqrt, max, min, floor } = Math

function garden() {
  let seed = 294357
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  const vertices = []
  const faces = []
  function patch(cols, rows, point) {
    for (let j = 0; j <= rows; j++) {
      for (let i = 0; i <= cols; i++) {
        const a = vertices.length
        vertices.push(...point(i / cols, j / rows))
        if (!i || !j) continue
        const b = a - 6 * (cols + 1)
        faces.push(b - 6, b, a, b - 6, a, a - 6)
      }
    }
  }

  // Soil, stones, and clumps of foliage at different depths give the
  // camera tracker features outside the flower and off the ground plane.
  for (let n = 0; n < 920; n++) {
    const angle = rand() * tau
    const r = 9 + 184 * sqrt(rand())
    const x = cos(angle) * r,
      y = sin(angle) * r
    const size = 1 + rand() * 5,
      tone = 51 + rand() * 116
    patch(5, 2, (u, v) => {
      const dx = cos(tau * u),
        dy = sin(tau * u)
      const w = size * (1.08 - v) * (0.78 + 0.35 * rand())
      const k = tone * (0.22 + 0.86 * v + rand() * 0.2 - dx * 0.21)
      return [x + w * dx, y + w * dy, v * size, k, k * 0.91, k * 0.77]
    })
  }
  for (let n = 0; n < 400; n++) {
    const angle = rand() * tau
    const r = 30 + 415 * rand()
    const x = r * cos(angle),
      y = r * sin(angle)
    const high = r > 188
    const z = high ? 12 + 115 * rand() : 0
    const span = high ? 32 + 57 * rand() : min(r * 0.38, 9 + 25 * rand())
    const green = rand() * 58 + 80
    if (high)
      patch(4, 1, (u, v) => [
        x + 1.6 * cos(tau * u),
        y + 1.6 * sin(tau * u),
        z * v,
        47,
        56 + 20 * cos(tau * u),
        27,
      ])
    for (let m = 0; m < 5; m++) {
      const dir = rand() * tau
      // Keep the tall border behind the entire camera path.
      const length = min(span * (0.5 + rand() * 0.7), high ? r - 156 : r * 0.43)
      const rise = length * (0.2 + 0.8 * rand())
      const width = length * (0.14 + 0.26 * rand())
      const tone = green * (0.6 + rand() * 0.6)
      const red = 0.43 + rand() * 0.38
      patch(4, 6, (a, t) => {
        const w = (2 * a - 1) * width * pow(sin(Math.PI * t), 0.75)
        const k = tone * (0.26 + 0.62 * t + (a === 0.5 ? 0.32 : 0) + 0.42 * rand())
        return [
          x + cos(dir) * length * t - sin(dir) * w,
          y + sin(dir) * length * t + cos(dir) * w,
          z + t * rise + sin(t * Math.PI) * 0.26 * length - Math.abs(w) * 0.23,
          k * red,
          k,
          k * 0.42,
        ]
      })
    }
  }

  const stemStart = faces.length
  patch(18, 10, (u, v) => {
    const k = 95 + 42 * cos(tau * u + 2.6) + 17 * rand()
    return [2.1 * cos(tau * u) + 3 * sin(v * Math.PI), 2.1 * sin(tau * u), v * 43, k * 0.6, k, k * 0.35]
  })

  // Cupped poppy. Vary the silhouette of each petal and the depth
  // and spacing of its folds, then lay veins and flecks along them.
  const bloomStart = faces.length
  for (let i = 0; i < 8; i++) {
    const a = (tau * i) / 8
    const inner = i % 2
    const radius = 46 + rand() * 3 - inner * 9
    const rise = 34 + rand() * 4 + inner * 3
    const spots = Array.from({ length: 62 }, () => [rand(), rand(), 0.008 + 0.017 * rand()])
    patch(52, 42, (u, t) => {
      const s = 2 * u - 1
      const f = 22 * u + 1.5 * t + a
      const fold = sin(f) + 0.38 * sin(1.84 * f) + 0.13 * sin(3.44 * f)
      const rim = sqrt(1 - s * s * 0.72)
      const arc = a + 0.71 * s + 0.12 * t + 0.02 * sin(f * 0.3)
      const r = 3 + (radius - 3) * rim * pow(t, 0.72)
      const x = r * cos(arc),
        y = r * sin(arc)
      const z = 37 + rise * t * rim * (1.72 - 0.72 * t) + 0.13 * y + (1.4 * fold + 9 * s * s) * t * t
      let k = 0.7 + 0.3 * t + 0.036 * fold + 0.04 * cos(3 * a) + 0.03 * rand()
      for (const [sx, sy, w] of spots) {
        if ((sx - u) ** 2 + (sy - t) ** 2 < w * w) k *= 0.66
      }
      const vein = 9 * sin(4.3 * f) + 10 * rand()
      return [
        x,
        y,
        z,
        270 * k,
        (41 + 97 * t * t + 17 * fold + vein + inner * 6) * k,
        (11 + 22 * t + vein) * k,
      ]
    })
  }

  // A ring of pollen around a raised golden seed head.
  patch(48, 18, (u, v) => {
    const r = 13 * sin(v * Math.PI),
      k = 0.55 + 0.4 * v + rand() * 0.18
    return [r * cos(tau * u), r * sin(tau * u), 36 + 31 * v, 249 * k, 164 * k, 15 * k]
  })
  for (let i = 0; i < 168; i++) {
    const a = i * 2.4
    const r = 13 * sqrt(i / 168)
    const z = 68 - r * r * 0.038 + rand() * 2
    const tone = 0.82 + 0.48 * rand()
    patch(6, 4, (u, v) => {
      const w = 1.45 * sin(v * Math.PI)
      const k = tone * (0.48 + v * 0.59 - 0.12 * cos(tau * u))
      return [
        r * cos(a) + w * cos(tau * u),
        r * sin(a) + w * sin(tau * u),
        z + 3.4 * v - 2,
        267 * k,
        189 * k,
        39 * k,
      ]
    })
  }
  const noise = Float32Array.from({ length: 65536 }, rand)
  return { vertices: new Float32Array(vertices), faces: new Uint32Array(faces), stemStart, bloomStart, noise }
}

function mottling(x, y) {
  const { noise } = scene
  const u = floor(x),
    v = floor(y)
  const i = u + 257 * v,
    s = x - u,
    t = y - v
  return (
    (1 - t) * ((1 - s) * noise[i & 65535] + s * noise[(i + 1) & 65535]) +
    t * ((1 - s) * noise[(i + 257) & 65535] + s * noise[(i + 258) & 65535])
  )
}

let scene

// Reference for the start screen. The scan itself uses only the rendered images.
export function flowerModel() {
  scene ??= garden()
  const { vertices, faces, bloomStart } = scene
  const first = faces[bloomStart]
  const positions = new Float32Array((vertices.length - first) / 2)
  for (let i = first; i < vertices.length; i += 6) {
    positions.set(vertices.subarray(i, i + 3), (i - first) / 2)
  }
  const indices = faces.subarray(bloomStart).map((v) => (v - first) / 6)
  return { positions, indices, doubleSided: true }
}

// Small CPU rasterizer so the example works in workers and in Node.
// Optional per-pixel labels are used for testing, never for reconstruction.
export function flowerPhoto(index, count, labels, elevation = 24) {
  scene ??= garden()
  const { vertices, faces, stemStart, bloomStart } = scene
  const data = new Uint8ClampedArray(side * side * 4)
  data.fill(255)
  const depth = new Float32Array(side * side).fill(Infinity)
  labels?.fill(0)
  const a = -Math.PI / 2 - (tau * index) / count
  const c = cos(a),
    s = sin(a),
    ca = cos((tau * elevation) / 360),
    sa = sin((tau * elevation) / 360)
  const points = new Float32Array(vertices.length / 2)
  for (let p = 0; p < vertices.length; p += 6) {
    const x = vertices[p],
      y = vertices[p + 1],
      z = vertices[p + 2] - 58
    const radial = x * c + y * s
    const w = 164 - radial * ca - z * sa
    const scale = 625 / w
    points[p / 2] = side / 2 + (-s * x + c * y) * scale
    points[p / 2 + 1] = side / 2 + (radial * sa - z * ca) * scale
    points[p / 2 + 2] = w
  }

  for (let i = 0; i < faces.length; i += 3) {
    const p = faces[i],
      q = faces[i + 1],
      r = faces[i + 2]
    const x = points[p / 2],
      y = points[p / 2 + 1],
      z = points[p / 2 + 2]
    const bx = points[q / 2],
      by = points[q / 2 + 1],
      bz = points[q / 2 + 2]
    const cx = points[r / 2],
      cy = points[r / 2 + 1],
      cz = points[r / 2 + 2]
    if (min(z, bz, cz) < 1) continue
    const minX = max(0, Math.ceil(min(x, bx, cx))),
      minY = max(0, Math.ceil(min(y, by, cy)))
    const maxX = min(side - 1, floor(max(x, bx, cx))),
      maxY = min(side - 1, floor(max(y, by, cy)))
    if (minX > maxX || minY > maxY) continue
    const dx = bx - x,
      dy = by - y,
      ex = cx - x,
      ey = cy - y
    const det = dx * ey - dy * ex
    if (!det) continue
    for (let v = minY; v <= maxY; v++)
      for (let u = minX; u <= maxX; u++) {
        const b = ((u - x) * ey - (v - y) * ex) / det,
          d = ((v - y) * dx - (u - x) * dy) / det
        if (b < -1e-5 || d < -1e-5 || b + d > 1.00001) continue
        const k = v * side + u
        const w = z + b * (bz - z) + d * (cz - z)
        if (w >= depth[k]) continue
        depth[k] = w
        if (labels) labels[k] = i >= bloomStart ? 1 : i >= stemStart ? 2 : 0
        for (let j = 3; j < 6; j++) {
          data[4 * k + j - 3] = (1 - b - d) * vertices[p + j] + b * vertices[q + j] + d * vertices[r + j]
        }
      }
  }
  // Project the remaining pixels onto a mottled soil plane. Fade the
  // high frequencies towards the horizon to keep distant features stable.
  for (let j = 0; j < side; j++) {
    const v = (j - side / 2) / 625
    const w = (58 + 164 * sa) / max(0.15, sa + ca * v)
    const radial = 164 * ca + w * (v * sa - ca)
    const far = min(1, w / 560)
    for (let i = 0; i < side; i++) {
      const k = j * side + i
      if (depth[k] < Infinity) continue
      const lateral = ((i - side / 2) * w) / 625
      const x = radial * c - lateral * s,
        y = radial * s + lateral * c
      const soil =
        14 + 44 * mottling(x / 19, y / 19) + 51 * mottling(x / 5, y / 5) + 64 * (1 - far) * mottling(x, y)
      const shade = min(1, 0.54 + (x * x + y * y) / 5400)
      data[4 * k] = soil * (0.92 - far * 0.49) * shade
      data[4 * k + 1] = soil * (0.66 + far * 0.11) * shade
      data[4 * k + 2] = soil * 0.38 * shade
    }
  }
  return { width: side, height: side, data }
}
