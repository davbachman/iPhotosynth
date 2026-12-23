// Project the editing volume and the printed ink into the photograph.
// A convex solid gives a single horizontal interval on each scan line.
function projector(P) {
  return (x, y, z = 0) => {
    const w = P[8] * x + P[9] * y + P[10] * z + P[11]
    return [(P[0] * x + P[1] * y + P[2] * z + P[3]) / w, (P[4] * x + P[5] * y + P[6] * z + P[7]) / w]
  }
}

function spans(width, height) {
  const left = new Int32Array(height).fill(width)
  const right = new Int32Array(height)
  function line([x, y], [u, v]) {
    const start = Math.max(0, Math.ceil(Math.min(y, v)))
    const end = Math.min(height - 1, Math.floor(Math.max(y, v)))
    for (let j = start; j <= end; j++) {
      const i = v === y ? x : x + ((u - x) * (j - y)) / (v - y)
      left[j] = Math.max(0, Math.min(left[j], Math.floor(i)))
      right[j] = Math.min(width, Math.max(right[j], Math.ceil(i) + 1))
    }
  }
  return { left, right, line }
}

function cylinder(width, height, project) {
  // The 55 × 110 mm radial and vertical limits, padded by 1 mm.
  const area = spans(width, height)
  const ring = (i, z) => project(56 * Math.cos((i * Math.PI) / 32), 56 * Math.sin((i * Math.PI) / 32), z)
  for (let i = 0; i < 64; i++) {
    for (const z of [0, 111]) area.line(ring(i, z), ring(i + 1, z))
    area.line(ring(i, 0), ring(i, 111))
  }
  return area
}

function square(area, project, x, y, side) {
  const r = side / 2
  const corners = [project(x - r, y - r), project(x + r, y - r), project(x + r, y + r), project(x - r, y + r)]
  for (let i = 0; i < 4; i++) area.line(corners[i], corners[(i + 1) % 4])
}

function inkMap(width, height, project, markers) {
  const ink = new Uint8Array(width * height)
  const cell = spans(width, height)
  const pad = Math.max(1, Math.round(Math.max(width, height) / 600))
  for (const { x, y, size, bits } of markers) {
    const n = bits ? 7 : 1
    const side = size / n
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) {
        if (i > 0 && i < 6 && j > 0 && j < 6 && bits[(j - 1) * 5 + i - 1] === '1') continue
        cell.left.fill(width)
        cell.right.fill(0)
        square(cell, project, x + (i - (n - 1) / 2) * side, y - (j - (n - 1) / 2) * side, side)
        // Allow a small error in the projected position and ink bleeding.
        for (let row = 0; row < height; row++) {
          if (!cell.right[row]) continue
          const a = Math.max(0, cell.left[row] - pad)
          const b = Math.min(width, cell.right[row] + pad)
          for (let k = Math.max(0, row - pad); k <= Math.min(height - 1, row + pad); k++) {
            ink.fill(1, k * width + a, k * width + b)
          }
        }
      }
    }
  }
  return ink
}

// Sample the exposed sheet or plain backdrop outside the object volume.
function background({ data, width, height }, area, paper, ink) {
  const hist = [new Uint32Array(256), new Uint32Array(256), new Uint32Array(256)]
  let count = 0
  for (let y = 0; y < height; y += 3) {
    const a = paper ? paper.left[y] : 0
    const b = paper ? paper.right[y] : width
    for (let x = a; x < b; x += 3) {
      if (x >= area.left[y] && x < area.right[y]) continue
      const i = y * width + x
      if (ink?.[i]) continue
      for (let c = 0; c < 3; c++) hist[c][data[i * 4 + c]]++
      count++
    }
  }
  if (count < 10) return paper ? [240, 240, 240] : [data[0], data[1], data[2]]
  return hist.map((channel) => {
    let remain = count / 2
    return channel.findIndex((n) => (remain -= n) <= 0)
  })
}

// Estimate changes in lighting from the backdrop just outside the search
// volume. Only nearby shades of the known background influence the result.
function flankLight({ data, width, height }, area, ink, rgb, light, side) {
  const values = new Float32Array(height).fill(light)
  const [r, g, b] = rgb
  for (let y = 0; y < height; y++) {
    if (!area.right[y]) continue
    let sum = 4 * light,
      weight = 4
    const edge = side < 0 ? area.left[y] : area.right[y]
    for (let d = 1; d < width / 6; d += 3) {
      const x = edge + side * d
      if (x < 0 || x >= width) break
      const i = y * width + x
      if (ink?.[i]) continue
      const dr = data[4 * i] - r,
        dg = data[4 * i + 1] - g,
        db = data[4 * i + 2] - b
      const delta = (dr + dg + db) / 3
      if (Math.abs(delta) > 90 || Math.max(dr, dg, db) - Math.min(dr, dg, db) > 38) continue
      sum += light + delta
      weight++
    }
    values[y] = sum / weight
  }
  return values
}

function wraps(i, step, width) {
  return (step === -1 && i % width === 0) || (step === 1 && i % width === width - 1)
}

// A dark pixel projected on top of black ink could be a marker or an
// occluding object. Extend the nearest unambiguous labels through the ink.
// Enclosed tags stay foreground, exposed tags disappear, even on dark scans.
function resolveInk(labels, queue, width, data) {
  const steps = [-1, 1, -width, width]
  let end = 0
  for (let i = 0; i < labels.length; i++) {
    if (labels[i] !== 2) continue
    let fill = -1
    for (const step of steps) {
      if (wraps(i, step, width)) continue
      const neighbor = labels[i + step]
      if (neighbor === 0) fill = Math.max(fill, 0)
      if (neighbor === 1) {
        // A saturated surface ending at gray ink has a visible boundary.
        // Keep this edge instead of extending the color into the tag.
        const k = (i + step) * 4
        const r = data[k],
          g = data[k + 1],
          b = data[k + 2]
        fill = Math.max(fill, Math.max(r, g, b) - Math.min(r, g, b) < 42 ? 1 : 0)
      }
    }
    if (fill >= 0) {
      // Defer applying frontier labels until the breadth-first traversal.
      // Otherwise their values would bleed in the direction of the scan.
      labels[i] = 3 + fill
      queue[end++] = i
    }
  }
  for (let k = 0; k < end; k++) {
    const i = queue[k]
    if (labels[i] >= 3) labels[i] -= 3
    for (const step of steps) {
      if (wraps(i, step, width)) continue
      const j = i + step
      if (labels[j] === 2) {
        labels[j] = labels[i]
        queue[end++] = j
      }
    }
  }
}

// Retain the substantial connected component closest to the mat's axis.
// A second pass fills tiny glints and sensor noise, preserving real holes.
function connected(labels, queue, width, project) {
  const [x0, y0] = project(0, 0)
  const [x1, y1] = project(0, 0, 110)
  const dx = x1 - x0,
    dy = y1 - y0
  const height = labels.length / width
  const steps = [-width, -1, 1, width]
  let best = 0,
    size = 0,
    seed = -1

  function visit(start, from, to) {
    queue[0] = start
    labels[start] = to
    let end = 1
    for (let k = 0; k < end; k++) {
      const i = queue[k]
      for (const step of steps) {
        if (wraps(i, step, width)) continue
        const j = i + step
        if (labels[j] !== from) continue
        labels[j] = to
        queue[end++] = j
      }
    }
    return end
  }

  for (let i = 0; i < labels.length; i++) {
    if (labels[i] !== 1) continue
    const count = visit(i, 1, 2)
    if (count < 10) continue
    let x = 0,
      y = 0
    for (let k = 0; k < count; k++) {
      x += queue[k] % width
      y += Math.floor(queue[k] / width)
    }
    x = x / count - x0
    y = y / count - y0
    const t = Math.max(0, Math.min(1, (x * dx + y * dy) / (dx * dx + dy * dy || 1)))
    const distance2 = (x - t * dx) ** 2 + (y - t * dy) ** 2
    const score = count / (1 + (100 * distance2) / (width * height)) ** 2
    if (score > best) {
      best = score
      seed = i
      size = count
    }
  }

  if (seed >= 0) visit(seed, 2, 1)
  for (let i = 0; i < labels.length; i++) if (labels[i] === 2) labels[i] = 0
  if (!size) return
  for (let i = 0; i < labels.length; i++) {
    if (labels[i]) continue
    const count = visit(i, 0, 2)
    if (count < Math.max(8, size * 0.0005)) {
      for (let k = 0; k < count; k++) labels[queue[k]] = 1
    }
  }
  for (let i = 0; i < labels.length; i++) if (labels[i] === 2) labels[i] = 0
}

/**
 * Binary silhouette from one 8-bit RGBA photograph. A positive sensitivity
 * includes lower contrasts. Pass a picked [r, g, b] to override auto sampling.
 */
export function segment(image, P, markers = [], sensitivity = 0, picked) {
  const { data, width, height } = image
  const project = projector(P)
  const area = cylinder(width, height, project)
  const paper = markers.length ? spans(width, height) : null
  if (paper) square(paper, project, 0, 0, 186)
  const ink = paper ? inkMap(width, height, project, markers) : null
  const rgb = picked ?? background(image, area, paper, ink)
  const [R, G, B] = rgb

  // Separate exposure from color change: a shadow mainly scales the
  // background RGB together, while a colored surface shifts the ratios.
  const light = (R + G + B) / 3
  const left = !picked && flankLight(image, area, ink, rgb, light, -1)
  const right = !picked && flankLight(image, area, ink, rgb, light, 1)
  const threshold = 2 ** (-sensitivity / 26)
  const labels = new Uint8Array(width * height)
  const queue = new Int32Array(labels.length)
  for (let y = 0; y < height; y++) {
    const start = picked ? light : left[y]
    const slope = picked ? 0 : (right[y] - start) / (area.right[y] - area.left[y] || 1)
    for (let x = area.left[y]; x < area.right[y]; x++) {
      const local = start + slope * (x - area.left[y])
      const dark = local - Math.max(32, local * 0.35) * threshold
      const bright = local + Math.max(40, (255 - local) * 0.23) * threshold
      const i = width * y + x
      const r = data[4 * i],
        g = data[4 * i + 1],
        b = data[4 * i + 2]
      const value = (r + g + b) / 3
      const scale = Math.min(1.5, value / Math.max(light, 1))
      const offset = value - light * scale
      const chroma = Math.max(
        Math.abs(r - R * scale - offset),
        Math.abs(g - G * scale - offset),
        Math.abs(b - B * scale - offset),
      )
      if (value < dark || value > bright || chroma > 23 * threshold) {
        labels[i] = ink?.[i] && chroma < 24 ? 2 : 1
      }
    }
  }
  if (ink) resolveInk(labels, queue, width, data)
  connected(labels, queue, width, project)
  return labels
}
