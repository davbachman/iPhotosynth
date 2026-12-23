import { candidatePairs, groupPasses } from './pairs.js'

// A frame needs support from more than one neighbor. A blurred frame can
// still match the near-duplicate beside it very well. Compare the number
// of matches to its second best neighbor with the rest of this scan.
function connectedGroups(views, matches, eligible) {
  const links = views.map(() => [])
  for (const { a, b, ia } of matches) {
    links[a].push({ i: b, count: ia.length })
    links[b].push({ i: a, count: ia.length })
  }
  const support = links.map((edges) => edges.sort((a, b) => b.count - a.count)[1]?.count ?? 0)
  const counts = support.filter(Boolean).sort((a, b) => a - b)
  if (counts.length < 8) return []
  const floor = Math.max(12, Math.floor(counts[Math.floor(counts.length / 2)] / 4))
  // If even the weakest frames are connected, try excluding the weakest
  // sixth. Keep ties, and never discard views just to meet a quota.
  const cutoff = Math.max(floor, counts[Math.min(counts.length - 8, Math.floor(counts.length / 6))])
  const unseen = new Set(eligible.filter((i) => support[i] >= floor))
  if (unseen.size === eligible.length) {
    for (const i of unseen) if (support[i] < cutoff) unseen.delete(i)
  }
  const groups = []
  for (const first of unseen) {
    const group = [first]
    unseen.delete(first)
    for (const at of group) {
      for (const { i, count } of links[at]) {
        if (count >= floor && unseen.delete(i)) group.push(i)
      }
    }
    if (group.length >= 8) groups.push(group.sort((a, b) => a - b))
  }
  return groups.sort((a, b) => b.length - a.length)
}

// COLMAP uses dense image indices. Keep keypoint indices and the original
// matching order intact. Features and matches are reused across all solves.
function compact(indices, matches) {
  const index = new Map(indices.map((i, j) => [i, j]))
  const pairs = []
  for (const { a, b, ia, ib } of matches) {
    if (index.has(a) && index.has(b)) pairs.push({ a: index.get(a), b: index.get(b), ia, ib })
  }
  return { indices, pairs }
}

export function* attempts(views, matches, evidence) {
  const all = views.map((_, i) => i)
  yield { indices: all, pairs: matches }
  // Preserve weak links across a shaky part of the lap on the first
  // compact retry. Then try the largest strongly connected group, or
  // a single lap if we could not find a smaller connected group.
  const supported = new Set()
  for (const { a, b } of matches) {
    supported.add(a)
    supported.add(b)
  }
  const eligible = all.filter((i) => supported.has(i) && views[i].mask.some(Boolean))
  const groups = connectedGroups(views, matches, eligible)
  const used = new Set([all.join()])
  let retries = 2
  const passes = groupPasses(views).sort((a, b) => b.length - a.length)
  for (const indices of [eligible, ...groups, ...passes]) {
    if (indices.length < 8 || used.has(indices.join())) continue
    const subset = compact(indices, matches)
    if (subset.pairs.length < 7) continue
    yield subset
    used.add(indices.join())
    if (--retries === 0) return
  }
  // Uniformly supported views can still have false long-range links.
  let previous = matches.length
  for (const window of [4, 3]) {
    const keys = new Set(candidatePairs(views, evidence, window).map(({ a, b }) => a * views.length + b))
    const pairs = matches.filter(({ a, b }) => keys.has(a * views.length + b))
    if (pairs.length >= 7 && pairs.length < previous) {
      yield { indices: all, pairs }
      previous = pairs.length
      if (--retries === 0) return
    }
  }
}

export function restoreIndices({ camera, images, points }, indices, size) {
  if (indices.length === size) return { camera, images, points }
  const original = Array.from({ length: size }, () => ({ registered: false }))
  indices.forEach((i, j) => (original[i] = images[j]))
  // The point cloud belongs to this solve. Remap observations in place
  // instead of allocating a second copy on the phone.
  for (const point of points) {
    for (const observation of point.track) observation[0] = indices[observation[0]]
  }
  return { camera, images: original, points }
}
