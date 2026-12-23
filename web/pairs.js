// Keep indices in acquisition order. A live scan can return to a height
// after visiting a different one, so a pass need not be a single run.
export function groupPasses(views) {
  const groups = new Map()
  views.forEach((v, i) => {
    const id = v.pass ?? 0
    if (!groups.has(id)) groups.set(id, [])
    groups.get(id).push(i)
  })
  return [...groups.values()]
}

function crossPass(views, visit) {
  const groups = groupPasses(views)
  for (let i = 0; i < groups.length; i++) {
    for (const other of groups.slice(i + 1)) {
      const [left, right] = [groups[i], other].sort((a, b) => b.length - a.length)
      const guided = [...left, ...right].every((i) => Number.isFinite(views[i].azimuth))
      visit(left, right, guided)
    }
  }
}

function pair(a, b) {
  return a < b ? { a, b } : { a: b, b: a }
}

// With no phone headings, use small sets of SIFT descriptors from up to
// twelve reference frames to find overlapping parts of two separate videos.
export function probePairs(views) {
  const probes = []
  crossPass(views, (left, right, guided) => {
    if (guided) return
    const stride = Math.ceil(left.length / 12)
    for (let i = 0; i < left.length; i += stride) {
      for (const b of right) probes.push(pair(left[i], b))
    }
  })
  return probes
}

export function matchingPlan(views) {
  const probes = probePairs(views)
  // Long imported clips provide many overlapping views. Keep full detail
  // for single laps and guided scans with fewer frames per angle.
  const featureLimit = probes.length && views.length > 70 ? 1500 : 2700
  return { multiple: groupPasses(views).length > 1, probes, featureLimit }
}

function circularDistance(a, b, length) {
  const d = Math.abs(a - b) % length
  return Math.min(d, length - d)
}

// Vote for the relative starting frame and walking direction. Local SIFT
// peaks can shift a little when the photographer changes speed.
function phase(left, right, matches) {
  const peaks = []
  for (const [i, a] of left.entries()) {
    let best = 0,
      j = 0
    for (const [k, b] of right.entries()) {
      const count = matches.get(a)?.get(b) ?? 0
      if (count > best) {
        best = count
        j = k
      }
    }
    if (best) peaks.push({ t: (i * right.length) / left.length, j, weight: Math.min(best, 60) })
  }
  let score = 0,
    fit
  for (const sign of [1, -1]) {
    for (let start = 0; start < right.length; start++) {
      let votes = 0,
        support = 0
      for (const { t, j, weight } of peaks) {
        const d = circularDistance(start + sign * t, j, right.length)
        if (d < 2.5) {
          support++
          votes += weight * (2.5 - d)
        }
      }
      if (support >= 3 && votes > score) {
        fit = { sign, start }
        score = votes
      }
    }
  }
  return fit
}

export function candidatePairs(views, probes = [], window = 5) {
  const links = new Map()
  function add(i, j) {
    if (i === j) return
    const { a, b } = pair(i, j)
    links.set(a * views.length + b, { a, b })
  }
  // Each lap has its own wraparound. Retain acquisition neighbors across
  // transitions, too, especially while raising or lowering the phone.
  for (const group of groupPasses(views)) {
    for (let i = 0; i < group.length; i++) {
      for (let d = 1; d <= window; d++) add(group[i], group[(i + d) % group.length])
    }
  }
  for (let i = 1; i < views.length; i++) {
    add(i - 1, i)
    if (i >= 2) add(i - 2, i)
  }
  // A retake can be far from its real neighbors in capture order.
  // Recheck the live links with the full reconstruction's SIFT matcher.
  const live = new Map()
  for (const [i, view] of views.entries()) {
    if (!view.links) continue
    for (const id of view.links) if (live.has(id)) add(live.get(id), i)
    live.set(view.liveId, i)
  }

  const matches = new Map()
  for (const { a, b, ia } of probes) {
    for (const [i, j] of [
      [a, b],
      [b, a],
    ]) {
      if (!matches.has(i)) matches.set(i, new Map())
      matches.get(i).set(j, ia.length)
    }
  }
  crossPass(views, (left, right, guided) => {
    const fit = !guided && phase(left, right, matches)
    for (const [i, a] of left.entries()) {
      if (guided) {
        const distance = (b) => circularDistance(views[a].azimuth, views[b].azimuth, 360)
        const nearest = [...right].sort((b, c) => distance(b) - distance(c))
        for (const b of nearest.slice(0, 3)) if (distance(b) <= 24) add(a, b)
      } else {
        const t = (i * right.length) / left.length
        const link = (j) => add(a, right[((Math.round(j) % right.length) + right.length) % right.length])
        if (fit) {
          for (let d = -1; d <= 1; d++) link(fit.start + fit.sign * t + d)
        } else {
          // Even with few features try comparable times in both directions.
          link(t)
          link(-t)
        }
        // Preserve direct evidence even if the lap did not have constant speed.
        const counts = matches.get(a)
        if (counts) {
          const nearest = right.filter((b) => counts.has(b)).sort((b, c) => counts.get(c) - counts.get(b))
          for (const b of nearest.slice(0, 2)) add(a, b)
          // A gradual change of height can leave just a short overlap near
          // the start of a clip. Match the neighbors of that visual anchor
          // in both directions, even if most of the two laps look different.
          if (nearest.length && !fit) {
            const j = right.indexOf(nearest[0])
            for (const p of left.slice(Math.max(0, i - 2), i + 3)) {
              for (const q of right.slice(Math.max(0, j - 1), j + 2)) add(p, q)
            }
          }
        }
      }
    }
  })
  // The single-pass solver is seeded and sensitive to match ordering.
  return [...links.values()].sort((p, q) => p.a - q.a || p.b - q.b)
}
