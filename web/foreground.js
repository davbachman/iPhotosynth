// Markerless scans keep the subject near the middle. Compare the distribution
// of colors there with the frame edges so the background can contain many
// colors (leaves, shadows and soil). Suppress exposure changes in chroma.
function bin(r, g, b) {
  const light = (r + 2 * g + b) / 4
  const scale = 11 / (light + 125)
  const u = Math.round((r - g) * scale) + 15
  const v = Math.round((b - g) * scale) + 15
  return (light >> 4) * 1024 + v * 32 + u
}

// Spread samples to neighboring shades before comparing the two histograms.
// U and V are always in [4,30], leaving one empty cell at either end.
function smooth(histogram, total) {
  const temp = new Float32Array(histogram.length)
  for (let i = 1; i < histogram.length - 1; i++) {
    temp[i] = histogram[i - 1] + 2 * histogram[i] + histogram[i + 1]
  }
  for (let i = 32; i < histogram.length - 32; i++) {
    histogram[i] = temp[i - 32] + 2 * temp[i] + temp[i + 32]
  }
  for (let i = 0; i < histogram.length; i++) {
    temp[i] = ((histogram[i - 1024] ?? 0) + 2 * histogram[i] + (histogram[i + 1024] ?? 0)) / total
  }
  return temp
}

function colorScores({ width, height, data }, bins) {
  const center = new Float32Array(16 * 1024)
  const rim = new Float32Array(center.length)
  let inside = 0,
    outside = 0
  for (let y = 0, i = 0; y < height; y++) {
    const dy = Math.abs((2 * y + 1) / height - 1)
    for (let x = 0; x < width; x++, i++) {
      const dx = Math.abs((2 * x + 1) / width - 1)
      const k = bin(data[4 * i], data[4 * i + 1], data[4 * i + 2])
      bins[i] = k
      if (Math.max(dx, dy) > 0.76) {
        rim[k]++
        outside++
      } else {
        const weight = dx * dx + dy * dy < 0.16 ? 4 : 1
        center[k] += weight
        inside += weight
      }
    }
  }
  const a = smooth(center, inside || 1)
  const b = smooth(rim, outside || 1)
  for (let k = 0; k < a.length; k++) {
    a[k] = a[k] / (a[k] + b[k] + 0.0002)
  }
  return a
}

// A sampled petal can seed the whole connected bloom, including its differently
// colored center. A sample of background explicitly excludes a range of shades.
function colorDistance(rgb, r, g, b) {
  const dy = (r + 2 * g + b) / 4
  const light = (rgb[0] + 2 * rgb[1] + rgb[2]) / 4
  const ratio = (dy + 125) / (light + 125)
  const du = r - g - ratio * (rgb[0] - rgb[1])
  const dv = b - g - ratio * (rgb[2] - rgb[1])
  return du * du + dv * dv + 0.25 * (dy - light) ** 2
}

// Label 8-connected regions so a petal joined by only a diagonal pixel is
// retained. Prefer one centered, substantial region over separate similar blooms.
function keepSubject(labels, width, height, picked) {
  // The queue stores each component in a contiguous range. Clear labels as
  // we visit, then restore just the winning range.
  const queue = new Int32Array(labels.length)
  let end = 0,
    best = 0,
    first = 0,
    last = 0
  const minSize = Math.max(8, labels.length * 0.00025)
  for (let i = 0; i < labels.length; i++) {
    if (!labels[i]) continue
    const start = end
    let hits = labels[i] === 2 ? 1 : 0,
      sx = 0,
      sy = 0
    queue[end++] = i
    labels[i] = 0
    for (let j = start; j < end; j++) {
      const p = queue[j],
        x = p % width
      sx += x
      sy += (p / width) | 0
      const lo = x ? -1 : 0,
        hi = x < width - 1 ? 1 : 0
      for (let row = p - width; row <= p + width; row += width) {
        for (let k = row + lo; k <= row + hi; k++) {
          if (!labels[k]) continue
          if (labels[k] === 2) hits++
          labels[k] = 0
          queue[end++] = k
        }
      }
    }
    const size = end - start
    if (size < minSize || size > labels.length * 0.85) continue
    const dx = sx / (width * size) - 0.5
    const dy = sy / (height * size) - 0.5
    const score = (picked ? hits : size) / (1 + 64 * (dx * dx + dy * dy)) ** 2
    if (score > best) {
      best = score
      first = start
      last = end
    }
  }
  for (let i = first; i < last; i++) labels[queue[i]] = 1
}

export function foreground(image, { sensitivity = 0, subject = null, background = null } = {}) {
  const { width, height, data } = image
  const labels = new Uint8Array(width * height)
  const bins = new Uint16Array(labels.length)
  const scores = colorScores(image, bins)
  const threshold = 0.74 - 0.004 * sensitivity
  const match = (48 + 0.6 * sensitivity) ** 2
  const reject = (32 - 0.4 * sensitivity) ** 2
  for (let i = 0; i < labels.length; i++) {
    const r = data[4 * i],
      g = data[4 * i + 1],
      b = data[4 * i + 2]
    if (background && colorDistance(background, r, g, b) < reject) continue
    if (subject && colorDistance(subject, r, g, b) < match) labels[i] = 2
    else if (scores[bins[i]] > threshold) labels[i] = 1
  }
  keepSubject(labels, width, height, subject)
  return labels
}
