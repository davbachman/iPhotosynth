import { distance } from './orbit.js'
import { newDirection, perPass, similarDirection } from './passes.js'

// Compare a small neighborhood even after a U-turn or change of height.
// A retake cannot confirm itself by matching a duplicate at the same angle.
export function neighbors(views, pose) {
  return views
    .filter((v) => v.P && v.registered !== false && !similarDirection(v, pose))
    .map((v) => ({ v, d: Math.hypot(distance(v.azimuth, pose.azimuth), v.elevation - pose.elevation) }))
    .filter(({ d }) => d <= 32)
    .sort((a, b) => a.d - b.d)
    .slice(0, 6)
    .map(({ v }) => ({ id: v.liveId, features: v.features }))
}

// Links are between persistent photo IDs, never strip positions. Rebuild the
// graph after deletions, so removing a bridge can reopen a gap. A successful
// full reconstruction takes precedence over the quick live checks.
export function connectedViews(views) {
  const graph = new Map()
  for (const v of views) {
    if (v.P && v.registered !== false) graph.set(v.liveId, [])
  }
  for (const v of views) {
    if (!graph.has(v.liveId)) continue
    for (const id of v.links) {
      if (!graph.has(id)) continue
      graph.get(v.liveId).push(id)
      graph.get(id).push(v.liveId)
    }
  }
  const anchors = views.filter((v) => v.registered && v.P).map((v) => v.liveId)
  function component(ids) {
    const reached = new Set(ids)
    for (const id of reached) {
      for (const other of graph.get(id)) reached.add(other)
      graph.delete(id)
    }
    return reached
  }
  let best = component(anchors)
  if (!anchors.length) {
    for (const id of graph.keys()) {
      const group = component([id])
      if (group.size >= 2 && group.size > best.size) best = group
    }
  }
  return views.filter((v) => best.has(v.liveId))
}

export function capturePlan(views, matched, pose, pass) {
  const confirmed = matched.filter((v) => v.pass === pass)
  if (!newDirection(confirmed, pose)) return null
  const group = views.filter((v) => v.pass === pass)
  const retry = group.find((v) => similarDirection(v, pose))
  const full = group.length >= perPass
  // At the limit, keep every confirmed frame. Only trade an unmatched
  // frame for a successful match, preferably at the same angle.
  const replace = full ? (retry ?? group.find((v) => !confirmed.includes(v))) : null
  // If the entire first sweep failed, a better-focused second sweep needs
  // a fresh starting frame before the next photo can match it.
  const restart = !matched.length && retry && !similarDirection(views.at(-1), pose)
  return { requireMatch: full || (!!retry && !restart), replace }
}

export function addCandidate(views, plan, view) {
  const next = views.filter((v) => v !== plan.replace)
  next.push(view)
  const matched = connectedViews(next)
  if (plan.requireMatch && !matched.includes(view)) return null
  return { views: next, matched }
}
