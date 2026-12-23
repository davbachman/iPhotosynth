// The live preview is small. A software depth buffer avoids opening a second
// WebGL context and keeps the mesh and the camera mask in the same pixels.
function prepare({ positions, indices, zOffset = 0 }) {
  const normals = new Float32Array(positions.length)
  for (let i = 0; i < indices.length; i += 3) {
    const a = 3 * indices[i],
      b = 3 * indices[i + 1],
      c = 3 * indices[i + 2]
    const u = positions[b] - positions[a]
    const v = positions[b + 1] - positions[a + 1]
    const w = positions[b + 2] - positions[a + 2]
    const x = positions[c] - positions[a]
    const y = positions[c + 1] - positions[a + 1]
    const z = positions[c + 2] - positions[a + 2]
    for (let j = i; j < i + 3; j++) {
      const k = 3 * indices[j]
      normals[k] += v * z - w * y
      normals[k + 1] += w * x - u * z
      normals[k + 2] += u * y - v * x
    }
  }
  for (let k = 0; k < normals.length; k += 3) {
    const length = Math.hypot(normals[k], normals[k + 1], normals[k + 2]) || 1
    for (let i = k; i < k + 3; i++) normals[i] /= length
  }
  return { positions, indices, normals, zOffset, screen: new Float32Array((5 * positions.length) / 3) }
}

function project({ positions, normals, screen, zOffset }, P, views) {
  const [ux, uy, uz, u0, vx, vy, vz, v0, tx, ty, tz, t0] = P
  // The depth row gives the optical axis except in parallel projection,
  // where we recover it from image right crossed with image down.
  const perspective = !!(tx || ty || tz)
  const fx = perspective ? tx : uy * vz - uz * vy
  const fy = perspective ? ty : uz * vx - ux * vz
  const fz = perspective ? tz : ux * vy - uy * vx
  const scale = 1 / (Math.hypot(fx, fy, fz) || 1)
  const directions = []
  for (const view of views) {
    const a = (view.azimuth * Math.PI) / 180
    const e = ((view.elevation ?? 0) * Math.PI) / 180
    if (!Number.isFinite(a + e)) continue
    directions.push(Math.cos(a) * Math.cos(e), Math.sin(a) * Math.cos(e), Math.sin(e))
  }

  for (let k = 0, i = 0; k < positions.length; k += 3, i += 5) {
    const x = positions[k],
      y = positions[k + 1],
      z = positions[k + 2] + zOffset
    const t = tx * x + ty * y + tz * z + t0
    screen[i] = (ux * x + uy * y + uz * z + u0) / t
    screen[i + 1] = (vx * x + vy * y + vz * z + v0) / t
    // Reciprocal depth varies linearly over the projected triangle.
    screen[i + 2] = t <= 0 ? NaN : perspective ? 1 / t : -(fx * x + fy * y + fz * z)
    const nx = normals[k],
      ny = normals[k + 1],
      nz = normals[k + 2]
    const facing = Math.max(0, -(nx * fx + ny * fy + nz * fz) * scale)
    screen[i + 3] = 0.56 + 0.33 * facing + 0.11 * nz
    // Angular support is an estimate, not an occlusion or accuracy test.
    // Blend between amber and mint for normals 36–46° from the best view.
    let best = 0
    for (let j = 0; j < directions.length && best < 0.81; j += 3) {
      best = Math.max(best, directions[j] * nx + directions[j + 1] * ny + directions[j + 2] * nz)
    }
    screen[i + 4] = Math.min(1, Math.max(0, (best - 0.69) / 0.12))
  }
}

function rasterize({ screen: s, indices }, { width, height, data }, depth) {
  depth.fill(-Infinity)
  for (let i = 0; i < indices.length; i += 3) {
    const a = 5 * indices[i],
      b = 5 * indices[i + 1],
      c = 5 * indices[i + 2]
    const x = s[a],
      y = s[a + 1]
    const u = s[b] - x,
      v = s[b + 1] - y
    const p = s[c] - x,
      q = s[c + 1] - y
    const area = u * q - v * p
    // The scan is a closed, outward-wound mesh. Image Y grows down.
    if (!(area < -1e-6) || !Number.isFinite(s[a + 2] + s[b + 2] + s[c + 2])) continue
    const left = Math.max(0, Math.ceil(Math.min(x, s[b], s[c])))
    const right = Math.min(width - 1, Math.floor(Math.max(x, s[b], s[c])))
    const top = Math.max(0, Math.ceil(Math.min(y, s[b + 1], s[c + 1])))
    const bottom = Math.min(height - 1, Math.floor(Math.max(y, s[b + 1], s[c + 1])))
    for (let row = top; row <= bottom; row++) {
      let pixel = row * width + left
      for (let col = left; col <= right; col++, pixel++) {
        const wb = ((col - x) * q - (row - y) * p) / area
        const wc = ((row - y) * u - (col - x) * v) / area
        const wa = 1 - wb - wc
        if (wa < -1e-6 || wb < -1e-6 || wc < -1e-6) continue
        const front = wa * s[a + 2] + wb * s[b + 2] + wc * s[c + 2]
        if (front <= depth[pixel]) continue
        depth[pixel] = front
        const light = wa * s[a + 3] + wb * s[b + 3] + wc * s[c + 3]
        const seen = wa * s[a + 4] + wb * s[b + 4] + wc * s[c + 4]
        const j = 4 * pixel
        data[j] = (255 - 215 * seen) * light
        data[j + 1] = (173 + 82 * seen) * light
        data[j + 2] = (33 + 167 * seen) * light
        data[j + 3] = 144 - 26 * seen
      }
    }
  }
}

function outline({ width, data }, mask) {
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i]) continue
    if (mask[i - 1] && mask[i + 1] && mask[i - width] && mask[i + width]) continue
    const j = i * 4
    data[j] = 204
    data[j + 1] = 255
    data[j + 2] = 241
    data[j + 3] = 255
  }
}

export function liveOverlay(canvas) {
  const ctx = canvas.getContext('2d', { alpha: true })
  let mesh, image, depth
  function clear() {
    ctx?.clearRect(0, 0, canvas.width, canvas.height)
  }
  return {
    setMesh(model) {
      mesh = model ? prepare(model) : null
    },
    draw({ P, width, height, mask }, views = []) {
      if (!ctx || !width || !height) return clear()
      if (!image || image.width !== width || image.height !== height) {
        canvas.width = width
        canvas.height = height
        image = ctx.createImageData(width, height)
        depth = new Float32Array(width * height)
      }
      image.data.fill(0)
      if (mesh && P) {
        project(mesh, P, views)
        rasterize(mesh, image, depth)
      }
      if (mask) outline(image, mask)
      ctx.putImageData(image, 0, 0)
    },
    clear,
    dispose() {
      clear()
      mesh = image = depth = null
      canvas.width = 0
      canvas.height = 0
    },
  }
}
