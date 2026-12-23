import rabbit from './rabbit.json' with { type: 'json' }
import { markers } from './mat.js'

// Render to pixels independently of the detector. Neither the reference mesh
// nor these projection parameters are passed to reconstruction.
export function examplePhoto(i, count, mat = true) {
  const width = mat ? 960 : 768,
    height = mat ? 720 : 768
  const data = new Uint8ClampedArray(width * height * 4)
  const depths = new Float32Array(width * height).fill(Infinity)
  const a = (i / count - 0.25) * 2 * Math.PI
  const c = Math.cos(a),
    s = Math.sin(a)
  const tilt = ((i % 3 === 0 ? 45 : 25) * Math.PI) / 180
  const ct = Math.cos(tilt),
    st = Math.sin(tilt)
  const distance = 355,
    focal = 930,
    target = 17
  function project(x, y, z) {
    const u = -s * x + c * y,
      r = c * x + s * y
    if (!mat) return [384 + 5.8 * u, 384 - 5.8 * (z - 55), distance - r]
    const w = distance - r * ct - (z - target) * st
    return [width / 2 + (focal * u) / w, height / 2 + (focal * (r * st - (z - target) * ct)) / w, w]
  }

  function triangle(A, B, C, light, ink) {
    const [x, y, z] = A,
      dx = B[0] - x,
      dy = B[1] - y,
      ex = C[0] - x,
      ey = C[1] - y
    const area = dx * ey - dy * ex
    if (!area) return
    const right = Math.min(width - 1, Math.ceil(Math.max(x, B[0], C[0])))
    const bottom = Math.min(height - 1, Math.ceil(Math.max(y, B[1], C[1])))
    const left = Math.max(0, Math.floor(Math.min(x, B[0], C[0])))
    for (let v = Math.max(0, Math.floor(Math.min(y, B[1], C[1]))); v <= bottom; v++) {
      for (let u = left; u <= right; u++) {
        const b = ((u - x) * ey - (v - y) * ex) / area,
          d = (dx * (v - y) - dy * (u - x)) / area
        if (b < -1e-5 || d < -1e-5 || b + d > 1.00001) continue
        const j = v * width + u
        const depth = z + (B[2] - z) * b + (C[2] - z) * d
        if (depths[j] < depth) continue
        if (!ink) depths[j] = depth
        data[4 * j] = ink ? light : light * 224
        data[4 * j + 1] = ink ? light : light * 105
        data[4 * j + 2] = ink ? light : light * 58
      }
    }
  }
  for (let j = 0; j < width * height; j++) {
    data[4 * j] = data[4 * j + 1] = data[4 * j + 2] = 245 - (16 * j) / (width * height)
    data[4 * j + 3] = 255
  }
  if (mat) {
    for (const { x, y, size, bits } of markers) {
      for (let row = 0; row < 7; row++)
        for (let col = 0; col < 7; col++) {
          if (row && col && row < 6 && col < 6 && bits[5 * (row - 1) + col - 1] === '1') continue
          const w = size / 7,
            l = x - size / 2 + col * w,
            t = y + size / 2 - row * w
          const A = project(l, t, 0),
            B = project(l + w, t, 0),
            C = project(l + w, t - w, 0),
            D = project(l, t - w, 0)
          triangle(A, B, C, 23, true)
          triangle(C, D, A, 23, true)
        }
    }
  }
  const { positions: p, indices } = rabbit
  const verts = []
  for (let j = 0; j < p.length; j += 3) verts.push(project(p[j], p[j + 1], p[j + 2]))
  for (let j = 0; j < indices.length; j += 3) {
    const A = verts[indices[j]],
      B = verts[indices[j + 1]],
      C = verts[indices[j + 2]]
    const [x, y, z] = B.map((n, k) => n - A[k]),
      [u, v, w] = C.map((n, k) => n - A[k])
    const nx = y * w - z * v,
      ny = z * u - x * w,
      nz = x * v - y * u
    const light = 0.55 + 0.52 * Math.max(0, (-0.43 * nx - 0.69 * ny - 0.55 * nz) / Math.hypot(nx, ny, nz))
    triangle(A, B, C, light, false)
  }
  return { data, width, height }
}
