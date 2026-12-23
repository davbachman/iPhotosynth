import { drawCoverage, liveSupported } from './camera.js'
import { frameReader } from './photos.js'
import { guidance, liveTicks, orientationPose, estimateFrame, sector } from './live-geometry.js'
import { addCandidate, capturePlan, connectedViews, neighbors } from './live-coverage.js'
import { liveOverlay } from './live-overlay.js'
import { heights, heightBand, perPass } from './passes.js'
import { previewMesh } from './preview.js'

const el = (id) => document.getElementById(id)
export const canGuide = liveSupported && !!window.DeviceOrientationEvent
const noMotion = 'Motion data unavailable. Allow motion access or use Record scan for a video lap.'

// Reject a stale camera frame when a newer orientation reading has already
// arrived. Include the background, since the subject may look symmetric.
function visualSample({ width, height, data }) {
  const gray = new Uint8Array(32 * 32)
  let detail = 0
  for (let j = 0; j < 32; j++) {
    for (let i = 0; i < 32; i++) {
      const y = Math.floor(((j + 0.5) * height) / 32)
      const x = Math.floor(((i + 0.5) * width) / 32)
      const k = 4 * (y * width + x)
      gray[j * 32 + i] = (data[k] + 2 * data[k + 1] + data[k + 2]) / 4
      detail += Math.abs(2 * data[k + 1] - data[k - 3] - data[k + 5])
    }
  }
  return { gray, detail: detail / gray.length }
}

function changed(a, b) {
  if (!b) return true
  let delta = 0
  for (let i = 0; i < a.length; i++) delta += Math.abs(a[i] - b[i])
  return delta / a.length > 3
}

export function guidedScan({ views: originals, work, interrupt, commit, warning }) {
  const dialog = el('guided')
  const video = el('guided-video')
  const canvas = el('overlay')
  const ring = el('guided-ring')
  const start = el('start-live'),
    pause = el('pause-live'),
    finish = el('finish-live')
  const badge = el('live-badge'),
    hint = el('guided-hint'),
    toggle = el('show-mesh')
  let current,
    views,
    nextId = 0
  function sensor(event) {
    if (!current) return
    current.pose = orientationPose(event, screen.orientation?.angle ?? window.orientation ?? 0)
    current.poseTime = performance.now()
  }
  function end(discard = false) {
    const s = current
    if (!s) return
    current = null
    clearTimeout(s.timer)
    removeEventListener('deviceorientation', sensor)
    s.stream?.getTracks().forEach((t) => t.stop())
    video.srcObject = null
    s.reader.release()
    s.overlay.dispose()
    interrupt()
    dialog.close()
    if (!discard && views !== originals) commit(views)
    views = null
  }
  function cancel() {
    if (views === originals || confirm('Discard the views taken since opening this camera?')) end(true)
  }
  el('cancel-live').onclick = cancel
  dialog.oncancel = (e) => {
    e.preventDefault()
    cancel()
  }
  dialog.onclose = () => {
    if (!dialog.open) end()
  }
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && current) end()
  })
  finish.onclick = () => end()
  pause.onclick = () => {
    const s = current
    s.paused = !s.paused
    s.revision++
    pause.textContent = s.paused ? 'Resume' : 'Pause'
    if (s.paused) hint.textContent = 'Paused. Tap a petal to change color for the next views.'
  }
  start.onclick = () => {
    const s = current
    s.started = true
    s.image = null
    s.revision++
    start.hidden = true
    pause.hidden = false
    finish.hidden = false
    badge.textContent = 'Walk slowly'
  }
  toggle.onclick = () => {
    canvas.hidden = !canvas.hidden
    toggle.setAttribute('aria-pressed', !canvas.hidden)
    toggle.textContent = canvas.hidden ? 'Show model' : 'Hide model'
  }
  video.onclick = (event) => {
    const s = current
    if (!s?.image || (s.started && !s.paused)) return
    const box = video.getBoundingClientRect()
    const { width, height, data } = s.image
    const x = Math.floor((width * (event.clientX - box.left)) / box.width)
    const y = Math.floor((height * (event.clientY - box.top)) / box.height)
    const k = 4 * (y * width + x)
    s.subject = [...data.slice(k, k + 3)]
    s.revision++
    badge.textContent = 'Color selected'
  }

  function directions(s, pose, message) {
    const pass = s.band ?? 0
    const groups = heights.map((_, i) => s.matched.filter((v) => v.pass === i))
    const coverage = groups.map((group, i) => guidance(group, pose, i))
    const group = groups[pass]
    const info = coverage[pass]
    const complete = coverage.map((c) => c.complete)
    for (const [i, label] of heights.entries()) {
      const item = el('band-' + i)
      item.textContent = label + ' ' + coverage[i].ticks.size + (complete[i] ? ' ✓' : '')
      item.classList.toggle('current', pass === i)
      item.setAttribute('aria-current', String(pass === i))
    }
    drawCoverage(ring, group, liveTicks, pose?.azimuth, info.ticks)
    ring.setAttribute(
      'aria-label',
      heights[pass] + ' · ' + info.ticks.size + ' of ' + liveTicks + ' angles matched',
    )
    if (info.target !== null) {
      const a = ((90 - info.target) * Math.PI) / 180
      ring.insertAdjacentHTML(
        'beforeend',
        '<circle cx="' +
          (46 + 25 * Math.sin(a)) +
          '" cy="' +
          (46 - 25 * Math.cos(a)) +
          '" r="4" stroke="#8c6200" stroke-width="2" fill="#ffda72"/>',
      )
    }
    el('guided-count').textContent =
      views.length + ' saved · ' + (info.complete ? 'Lap covered' : s.matched.length + ' matched')
    let suggestion = info.hint
    if (!info.complete && group.length >= perPass)
      suggestion = 'Height full. Remove a photo in review to retry.'
    else if (info.complete) {
      if (complete.every(Boolean)) suggestion = 'All three heights covered. Tap Done to review.'
      else if (!complete[0]) suggestion = 'Move level with the bloom for the side pass.'
      else if (!complete[1]) suggestion = 'Raise the phone slowly. Aim down 40° for the top or tap Done.'
      else suggestion = 'Lower the phone slowly. Aim up 7° from below or tap Done.'
    } else if (views.length === 1)
      suggestion = 'Keep circling slowly. The first two matching views turn green together.'
    else if (views.length && !s.matched.length)
      suggestion =
        views.length >= 8
          ? 'No matches yet. Focus on textured details or tap Done to try an estimate.'
          : 'No matches yet. Keep details in focus as you circle slowly.'
    else if (
      pose &&
      !info.ticks.has(sector(pose.azimuth)) &&
      views.some((v) => v.pass === pass && sector(v.azimuth) === sector(pose.azimuth))
    )
      suggestion = group.length
        ? 'No match here yet. Move back to green, then cross the gap slowly.'
        : 'Return to a matched height, then change height slowly.'
    if (!s.paused)
      hint.textContent =
        message || (s.started ? suggestion : 'Tap the subject to pick its color. Green ticks show matches.')
    if (s.started) {
      badge.textContent =
        (Number(canvas.dataset.views) > 0 ? 'Estimated shape' : 'Capturing outlines') +
        (pose
          ? ' · ' + Math.round(Math.abs(pose.elevation)) + '° ' + (pose.elevation < 0 ? 'up' : 'down')
          : '')
    }
    el('legend').hidden = !Number(canvas.dataset.views)
    finish.disabled = !views.length
  }

  async function refreshPreview(s) {
    // Retain an outline-based preview for subjects with too little texture.
    // Only matched views ever contribute to the mint coverage shading.
    const source = s.matched.length >= 4 ? s.matched : views.filter((v) => v.P)
    if (source.length < 4) return
    const mesh = await previewMesh(source, work)
    if (current !== s) return
    s.overlay.setMesh(mesh)
    canvas.dataset.views = String(source.length)
  }
  async function inspect(s) {
    const revision = s.revision
    const active = () => current === s && revision === s.revision
    const pose = s.pose
    if (!pose || performance.now() - s.poseTime > 1800) {
      start.disabled = true
      s.overlay.clear()
      directions(
        s,
        null,
        performance.now() - s.opened > 3500 ? noMotion : 'Hold the phone upright and aim slightly down.',
      )
      return
    }
    if (video.readyState < 2 || video.currentTime === s.lastFrame) return
    s.lastFrame = video.currentTime
    const image = s.reader.sample(video, 'free')
    s.band = heightBand(pose.elevation, s.band)
    const pass = s.band
    if (!s.started || s.paused) s.image = image
    const { gray, detail } = visualSample(image)
    const plan =
      s.started && !s.paused && detail >= 1.25 && changed(gray, s.previous)
        ? capturePlan(views, s.matched, pose, pass)
        : null
    const result = await work(
      { mode: 'free', subject: s.subject, image, neighbors: plan ? neighbors(views, pose) : null },
      s.started && !s.paused ? [image.data.buffer] : [],
    )
    if (!active()) return
    const estimate = estimateFrame(result, pose)
    const view = { ...result, ...estimate, subject: s.subject, pass, live: true }
    const first = views[0]
    let message = estimate.hint
    if (first && (first.width !== view.width || first.height !== view.height))
      message = 'Return the phone to its original orientation.'
    else if (pose.elevation < -72 || pose.elevation > 82)
      message = 'Tilt toward the sides so the phone can track your direction.'
    else if (detail < 1.25) message = 'Hold steady and wait for focus.'
    start.disabled = !!message
    if (plan && !message) {
      view.liveId = nextId++
      const next = addCandidate(views, plan, view)
      if (next) {
        const photo = await s.reader.encode()
        if (!active()) return
        Object.assign(view, photo)
        views = next.views
        s.matched = next.matched
        s.previous = gray
        directions(s, pose)
        try {
          await refreshPreview(s)
        } catch {
          if (!active()) return
          message = 'Check the outline and keep the subject centered.'
        }
      } else s.previous = gray
    }
    if (!active()) return
    if (!canvas.hidden) {
      if (!estimate.P) s.overlay.clear()
      else s.overlay.draw(view, s.matched)
    }
    directions(s, pose, message)
  }
  async function loop(s) {
    if (s !== current) return
    const time = performance.now()
    try {
      await inspect(s)
    } catch (error) {
      if (s !== current) return
      end()
      warning(error.message)
      return
    }
    if (s === current) s.timer = setTimeout(() => loop(s), Math.max(12, 120 - (performance.now() - time)))
  }
  return async function open() {
    if (current || originals.some((v) => !v.live)) return
    warning()
    // Keep replacements provisional so Cancel can restore even a full pass.
    views = originals
    for (const v of views) v.P = estimateFrame(v, v).P
    const s = (current = {
      reader: frameReader(),
      overlay: liveOverlay(canvas),
      matched: connectedViews(views),
      subject: views.at(-1)?.subject,
      revision: 0,
    })
    start.textContent = views.length ? 'Continue scan' : 'Start scan'
    start.disabled = true
    start.hidden = false
    pause.disabled = false
    pause.textContent = 'Pause'
    el('legend').hidden = pause.hidden = finish.hidden = true
    toggle.setAttribute('aria-pressed', 'true')
    toggle.textContent = 'Hide model'
    canvas.hidden = false
    canvas.dataset.views = '0'
    badge.textContent = 'Center the subject'
    directions(s, null, 'Allow motion and camera access to start.')
    dialog.showModal()
    try {
      // Safari requires this prompt in the original tap handler.
      if (
        DeviceOrientationEvent.requestPermission &&
        (await DeviceOrientationEvent.requestPermission()) !== 'granted'
      ) {
        if (current === s) {
          end()
          warning(noMotion)
        }
        return
      }
      if (current !== s) return
      addEventListener('deviceorientation', sensor)
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1440 } },
        audio: false,
      })
      if (current !== s) {
        stream.getTracks().forEach((t) => t.stop())
        return
      }
      s.stream = stream
      stream.getVideoTracks()[0].onended = () => {
        if (current === s) {
          end()
          warning('Camera interrupted. Captured views are available to review.')
        }
      }
      video.srcObject = stream
      await video.play()
      if (s !== current) return
      if (views.length >= 4) {
        try {
          await refreshPreview(s)
        } catch {
          if (s !== current) return
        }
      }
      s.opened = performance.now()
      loop(s)
    } catch {
      if (current === s) {
        end()
        warning('Allow motion and camera access for Live scan, or use Record scan.')
      }
    }
  }
}
