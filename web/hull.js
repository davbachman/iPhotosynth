import { refineTop, refineUnderside } from './surface.js'

// The printed mat is the XY plane. Positions and distances are in millimeters.
// Back-project a silhouette's bounding rectangle, including a one-pixel
// margin for bilinear sampling. Each half-space is expanded by a coarse
// cell's projected radius, so even a corner grazing the cone is retained.
function maskCone({ width, height, mask, P }, halfXY, halfZ) {
  let left = width,
    right = -1,
    top = height,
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
  if (right < 0) return () => false
  const planes = []
  function plane(row, sign, depth) {
    const a = sign * P[row] + depth * P[8]
    const b = sign * P[row + 1] + depth * P[9]
    const c = sign * P[row + 2] + depth * P[10]
    const d = sign * P[row + 3] + depth * P[11]
    planes.push([a, b, c, d + (Math.abs(a) + Math.abs(b)) * halfXY + Math.abs(c) * halfZ])
  }
  plane(0, 1, 1 - left)
  plane(0, -1, right + 1)
  plane(4, 1, 1 - top)
  plane(4, -1, bottom + 1)
  plane(8, 1, 0) // positive camera depth
  return (x, y, z) => {
    for (const [a, b, c, d] of planes) if (a * x + b * y + c * z + d < 0) return false
    return true
  }
}

// Fit small objects without moving the origin or allocating a larger grid.
// Only discard cells excluded by more views than the final carve allows.
function fitVolume(views, radius, height, pitch, tolerance) {
  const n = 48,
    dx = (2 * radius) / n,
    dz = height / n
  // Aim at subjects under 70 mm, allowing one coarse cell on either side.
  const limit = 70 + 2 * Math.max(dx, dz)
  const cones = views.map((view) => maskCone(view, dx / 2, dz / 2))
  let reach = 0
  for (let k = 0; k < n; k++) {
    const z = (k + 0.5) * dz
    for (let j = 0; j < n; j++) {
      const y = (j + 0.5) * dx - radius
      for (let i = 0; i < n; i++) {
        const x = (i + 0.5) * dx - radius
        const extent = Math.max((Math.max(Math.abs(x), Math.abs(y)) + dx / 2) / radius, (z + dz / 2) / height)
        if (extent <= reach) continue
        let missed = 0
        for (const covers of cones) {
          if (!covers(x, y, z) && ++missed > tolerance) break
        }
        if (missed > tolerance) continue
        reach = extent
        if (reach * Math.max(2 * radius, height) > limit) return 1
      }
    }
  }
  if (!reach) return 1
  // Leave room for smoothing and limit the mesh density for tiny objects.
  const margin = Math.max(2, 3 * pitch)
  return Math.min(1, Math.max(44 / Math.min(2 * radius, height), reach + margin / Math.min(radius, height)))
}

// A signed image distance makes the zero crossing continuous between pixels.
function silhouette({ width: w, height: h, mask }) {
  const d = new Float32Array(w * h).fill(1e6)
  // Two-pass chamfer distance to the nearest opposite label.
  for (const step of [1, -1]) {
    for (let y = 0; y < h; y++) {
      let i = step > 0 ? y * w : d.length - 1 - y * w
      for (let x = 0; x < w; x++, i += step) {
        const up = i - w * step
        const m = !!mask[i]
        let a = d[i]
        if (x) a = Math.min(a, m === !!mask[i - step] ? d[i - step] + 1 : 1)
        if (y) {
          a = Math.min(a, m === !!mask[up] ? d[up] + 1 : 1)
          if (x) a = Math.min(a, m === !!mask[up - step] ? d[up - step] + Math.SQRT2 : Math.SQRT2)
          if (x + 1 < w) a = Math.min(a, m === !!mask[up + step] ? d[up + step] + Math.SQRT2 : Math.SQRT2)
        }
        d[i] = a
      }
    }
  }
  for (let i = 0; i < d.length; i++) d[i] = (mask[i] ? 1 : -1) * (d[i] - 0.5)
  return d
}

// The k-th smallest distance is positive where fewer than k masks disagree.
// Quantize to 1/48 voxel and keep only the required order statistics.
function intersect(view, layers, grid) {
  const { width, height, P } = view
  const { w, h, dx, dz, slice } = grid
  const d = silhouette(view)
  const [ux, uy, uz, u0, vx, vy, vz, v0, tx, ty, tz, t0] = P
  // For a perspective camera remove the principal-point contribution from
  // row 0, so depth / focal converts image distances to world distances.
  const axis = Math.hypot(tx, ty, tz)
  const focal = axis
    ? Math.hypot(uy * tz - uz * ty, uz * tx - ux * tz, ux * ty - uy * tx) / axis
    : Math.hypot(ux, uy, uz)
  const units = 48 / (dx * focal)
  const x0 = ((3 - w) * dx) / 2
  const field = layers.at(-1)
  for (let iz = 1; iz < h - 1; iz++) {
    const z = (iz - 0.5) * dz
    for (let iy = 1; iy < w - 1; iy++) {
      const y = x0 + (iy - 1) * dx
      let u = ux * x0 + uy * y + uz * z + u0
      let v = vx * x0 + vy * y + vz * z + v0
      let t = tx * x0 + ty * y + tz * z + t0
      let i = iz * slice + iy * w + 1
      for (let x = 1; x < w - 1; x++, i++, u += ux * dx, v += vx * dx, t += tx * dx) {
        if (field[i] === -127) continue
        const px = u / t,
          py = v / t
        let value = -127
        if (t > 0 && px >= 0 && py >= 0 && px < width - 1 && py < height - 1) {
          const col = px | 0,
            row = py | 0
          const s = row * width + col
          const sx = px - col
          const top = d[s] + sx * (d[s + 1] - d[s])
          const bottom = d[s + width] + sx * (d[s + width + 1] - d[s + width])
          const distance = top + (py - row) * (bottom - top)
          value = Math.max(-127, Math.round(distance * t * units))
        }
        if (value >= field[i]) continue
        let rank = layers.length - 1
        while (rank && value < layers[rank - 1][i]) {
          layers[rank][i] = layers[rank - 1][i]
          rank--
        }
        layers[rank][i] = value
      }
    }
  }
}

// Separable binomial smoothing before contouring. Extend to the edges of the
// scan volume so that rounding the silhouette doesn't lift it off the bed.
function smooth(field, { w, h, slice }) {
  let temp = new Int8Array(field.length)
  for (const step of [1, w, slice]) {
    for (let z = 1; z < h - 1; z++) {
      for (let y = 1; y < w - 1; y++) {
        let i = z * slice + y * w + 1
        for (let x = 1; x < w - 1; x++, i++) {
          const pos = step === 1 ? x : step === w ? y : z
          const end = step === slice ? h - 2 : w - 2
          const a = pos === 1 ? field[i] : field[i - step]
          const b = pos === end ? field[i] : field[i + step]
          temp[i] = Math.round((a + 2 * field[i] + b) * 0.25)
        }
      }
    }
    const previous = field
    field = temp
    temp = previous
  }
  // Intersect with the scan volume. The padding is half a voxel outside
  // each face, so the bottom plane will be at z = 0.
  for (let z = 0; z < h; z++) {
    for (let y = 0; y < w; y++) {
      const row = z * slice + y * w
      const edge = Math.min(z, h - 1 - z, y, w - 1 - y)
      for (let x = 0; x < w; x++) {
        const distance = Math.min(edge, x, w - 1 - x)
        if (distance === 0) field[row + x] = -24
        if (distance === 1) field[row + x] = Math.min(field[row + x], 24)
      }
    }
  }
  return field
}

// Retain one connected body. Fill enclosed voids so the STL has a single
// exterior shell. The uncarved padding around the grid is always exterior.
function solid(field, { w, slice }) {
  const visited = new Uint8Array(field.length)
  const queue = new Uint32Array(field.length)
  const offsets = [-1, 1, -w, w, -slice, slice]
  function flood(start, inside, mark) {
    queue[0] = start
    visited[start] = mark
    let end = 1
    for (let k = 0; k < end; k++) {
      const i = queue[k]
      for (let j = 0; j < 6; j++) {
        const q = i + offsets[j]
        if (q >= 0 && q < field.length && visited[q] !== mark && field[q] > 0 === inside) {
          visited[q] = mark
          queue[end++] = q
        }
      }
    }
    return end
  }
  let largest = 0,
    seed = 0
  for (let i = 0; i < field.length; i++) {
    if (field[i] <= 0 || visited[i]) continue
    const count = flood(i, true, 1)
    if (count > largest) {
      largest = count
      seed = i
    }
  }
  if (!largest) {
    const error = new Error(
      'The silhouettes don’t overlap. Check the outlines and retake any misaligned views.',
    )
    error.code = 'NO_OVERLAP'
    throw error
  }
  flood(seed, true, 2)
  for (let i = 0; i < field.length; i++) {
    if (visited[i] === 1) field[i] = -127
  }
  flood(0, false, 3)
  for (let i = 0; i < field.length; i++) {
    if (!visited[i]) field[i] = 127
    // Keep intersections strictly off grid vertices, including exact zeros.
    if (field[i] === 0) field[i] = -1
  }
}

// Triangulate each cube as six tetrahedra sharing the same body diagonal.
// This resolves ambiguous faces identically in neighboring cells. The corner
// number is a bit mask (x=1, y=2, z=4). All tetrahedra are right handed.
const tetrahedra = [
  [0, 1, 3, 7],
  [0, 3, 2, 7],
  [0, 2, 6, 7],
  [0, 6, 4, 7],
  [0, 4, 5, 7],
  [0, 5, 1, 7],
]
const cases = Array.from({ length: 256 }, (_, mask) => {
  const faces = []
  for (const tet of tetrahedra) {
    const inside = [],
      outside = []
    let flip = 0
    for (const v of tet) {
      if (mask & (1 << v)) {
        inside.push(v)
        flip ^= outside.length & 1 // parity of sorting interior vertices first
      } else outside.push(v)
    }
    const edge = (i, j) => [Math.min(i, j), Math.max(i, j)]
    const triangle = (a, b, c) => (flip ? faces.push(a, c, b) : faces.push(a, b, c))
    if (inside.length === 1) triangle(...outside.map((i) => edge(inside[0], i)))
    if (outside.length === 1) triangle(...inside.map((i) => edge(outside[0], i)))
    if (inside.length === 2) {
      const [a, b] = inside,
        [c, d] = outside
      triangle(edge(a, c), edge(a, d), edge(b, c))
      triangle(edge(b, c), edge(a, d), edge(b, d))
    }
  }
  return faces
})

// All seven edges out of corner zero occur in this cell. Count each mesh
// vertex in the cell where its edge starts to allocate exact output buffers.
const starts = cases.map((_, mask) => {
  let count = 0
  for (let j = 1; j < 8; j++) if ((mask ^ (mask >> j)) & 1) count++
  return count
})

// In a turntable scan the object can start above the mat. Trim up to a
// fifth of one voxel from that tip to create a small flat contact patch.
// Slide intersections along their grid edges to avoid collapsing triangles.
function contactPlane(field, { w, slice }) {
  const z = Math.floor(field.findIndex((value) => value > 0) / slice) - 1
  const start = (z + 1) * slice
  let t = 1
  const offsets = [slice, slice + 1, slice + w, slice + w + 1]
  for (let i = start; i < start + slice; i++) {
    if (field[i] <= 0) continue
    for (const offset of offsets) {
      const d = field[i - offset]
      t = Math.min(t, d / (d - field[i]))
    }
  }
  if (z > 0 || t > 0.5) t += Math.min(0.2, (1 - t) / 2)
  return { z, t }
}

function contour(field, { w, h, slice, dx, dz }) {
  const bed = contactPlane(field, { w, slice })
  const offsets = [0, 1, w, w + 1, slice, slice + 1, slice + w, slice + w + 1]
  const cells = new Uint8Array(field.length)
  let vertices = 0,
    size = 0
  for (let z = 0; z < h - 1; z++) {
    for (let y = 0; y < w - 1; y++) {
      let i = z * slice + y * w
      for (let x = 0; x < w - 1; x++, i++) {
        let bits = 0
        for (let j = 0; j < 8; j++) {
          if (field[i + offsets[j]] > 0) bits |= 1 << j
        }
        if (!bits || bits === 255) continue
        cells[i] = bits
        vertices += starts[bits]
        size += cases[bits].length
      }
    }
  }
  // Every edge has one of seven positive directions. Share vertices across
  // adjacent triangles, retaining cache entries for only two grid slices.
  const cache = new Int32Array(slice * 14).fill(-1)
  const positions = new Float32Array(3 * vertices),
    indices = new Uint32Array(size)
  let point = 0,
    index = 0
  for (let z = 0; z < h - 1; z++) {
    const next = ((z + 1) % 2) * slice * 7
    cache.fill(-1, next, next + slice * 7)
    for (let y = 0; y < w - 1; y++) {
      for (let x = 0; x < w - 1; x++) {
        const i = z * slice + y * w + x
        if (!cells[i]) continue
        const triangles = cases[cells[i]]
        for (let j = 0; j < triangles.length; j++) {
          const [lo, hi] = triangles[j]
          const a = i + offsets[lo],
            b = i + offsets[hi]
          const dir = hi - lo
          const id = (a % (slice * 2)) * 7 + dir - 1
          if (cache[id] === -1) {
            const x1 = x + (lo & 1),
              y1 = y + ((lo >> 1) & 1),
              z1 = z + (lo >> 2)
            let t = field[a] / (field[a] - field[b])
            if (z1 === bed.z && dir & 4) t = Math.max(t, bed.t)
            const pz = (z1 - bed.z + t * (dir >> 2) - bed.t) * dz
            const middle = (w - 1) / 2
            cache[id] = point / 3
            positions[point++] = (x1 - middle + t * (dir & 1)) * dx
            positions[point++] = (y1 - middle + t * ((dir >> 1) & 1)) * dx
            positions[point++] = pz
          }
          indices[index++] = cache[id]
        }
      }
    }
  }
  return { positions, indices, zOffset: (bed.z + bed.t - 0.5) * dz }
}

export function carve(
  views,
  { radius, height, resolution, tolerance = 0, adaptive = false, surface, underside },
  progress = () => {},
) {
  if (!Number.isInteger(tolerance) || tolerance < 0 || tolerance >= views.length) {
    throw new Error('More views are needed to build the model.')
  }
  if (!(radius > 0 && height > 0 && resolution > 1)) throw new Error('Invalid scan dimensions.')
  const pitch = Math.max(2 * radius, height) / resolution
  const w = Math.ceil((2 * radius) / pitch) + 2,
    h = Math.ceil(height / pitch) + 2
  const fit = adaptive ? fitVolume(views, radius, height, pitch, tolerance) : 1
  const grid = { w, h, dx: (2 * radius * fit) / (w - 2), dz: (height * fit) / (h - 2), slice: w * w }
  const layers = Array.from({ length: tolerance + 1 }, () => new Int8Array(w * w * h).fill(127))
  const total = views.length + 2
  for (let i = 0; i < views.length; i++) {
    intersect(views[i], layers, grid)
    progress(i + 1, total)
  }
  const raw = layers.pop()
  layers.length = 0
  const refined = refineTop(raw, grid, surface)
  const refinedBelow = refineUnderside(raw, grid, underside)
  const field = smooth(raw, grid)
  solid(field, grid)
  progress(total - 1, total)
  const mesh = contour(field, grid)
  progress(total, total)
  if (refined) mesh.refined = true
  if (refinedBelow) mesh.refinedBelow = true
  return mesh
}

export function toSTL(positions, indices, scale = 1) {
  const data = new ArrayBuffer(84 + (indices.length / 3) * 50)
  const out = new DataView(data)
  out.setUint32(80, indices.length / 3, true)
  let offset = 84
  function write(value) {
    out.setFloat32(offset, value, true)
    offset += 4
  }
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i] * 3,
      b = indices[i + 1] * 3,
      c = indices[i + 2] * 3
    const ux = positions[b] - positions[a],
      uy = positions[b + 1] - positions[a + 1],
      uz = positions[b + 2] - positions[a + 2]
    const vx = positions[c] - positions[a],
      vy = positions[c + 1] - positions[a + 1],
      vz = positions[c + 2] - positions[a + 2]
    const x = uy * vz - uz * vy,
      y = uz * vx - ux * vz,
      z = ux * vy - uy * vx
    const length = Math.hypot(x, y, z)
    write(x / length)
    write(y / length)
    write(z / length)
    for (let j = 0; j < 3; j++) {
      const v = 3 * indices[i + j]
      write(positions[v] * scale)
      write(positions[v + 1] * scale)
      write(positions[v + 2] * scale)
    }
    offset += 2
  }
  return data
}
