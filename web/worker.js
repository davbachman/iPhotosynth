import { analyze } from './scan.js'
import { carve } from './hull.js'
import { scanFrame } from './orbit.js'
import { foreground } from './foreground.js'
import { matchPair } from './sift.js'

// Neighbors in capture order overlap most. Include the join at the end of the lap.
function matchLap(frames) {
  const pairs = []
  const n = frames.length
  for (let a = 0; a < n; a++) {
    for (let b = a + 1; b < n; b++) {
      if (Math.min(b - a, n - b + a) <= 5) pairs.push({ a, b })
    }
  }
  const matches = []
  for (const [i, { a, b }] of pairs.entries()) {
    const { ia, ib } = matchPair(frames[a], frames[b])
    if (ia.length >= 12) matches.push({ a, b, ia, ib })
    self.postMessage({ done: i + 1, total: pairs.length })
  }
  return matches
}

self.onmessage = ({ data }) => {
  try {
    if (data.descriptors) {
      self.postMessage({ result: matchLap(data.descriptors) })
    } else if (data.mode === 'free') {
      const { width, height } = data.image
      const mask = foreground(data.image, { subject: data.subject })
      self.postMessage({ result: { width, height, mask, free: true } }, [mask.buffer])
    } else if (data.angles) {
      const result = scanFrame(data.image, data.angles)
      self.postMessage({ result }, result.view ? [result.view.mask.buffer] : [])
    } else if (data.image) {
      const result = analyze(data.image, data.mode, data.index, data.count)
      self.postMessage({ result }, [result.mask.buffer])
    } else {
      const result = carve(data.views, data.options, (done, total) => self.postMessage({ done, total }))
      self.postMessage({ result }, [result.positions.buffer, result.indices.buffer])
    }
  } catch (e) {
    self.postMessage({ error: e.message })
  }
}
