import { drawCoverage, liveSupported } from './camera.js'
import { frameReader } from './photos.js'
import { guidance, orientationPose, estimateFrame } from './live-geometry.js'
import { liveOverlay } from './live-overlay.js'
import { distance } from './orbit.js'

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

// A small copy keeps preview intersections cheap while the original masks
// and camera frames remain available for full photogrammetry.
function miniature({ width, height, mask, P }) {
  const w = Math.round((144 * width) / Math.max(width, height))
  const h = Math.round((144 * height) / Math.max(width, height))
  const small = new Uint8Array(w * h)
  for (let y = 0; y < h; y++) {
    const row = width * Math.floor(((y + 0.5) * height) / h)
    for (let x = 0; x < w; x++) small[y * w + x] = mask[row + Math.floor(((x + 0.5) * width) / w)]
  }
  return {
    width: w,
    height: h,
    mask: small,
    P: P.map((v, i) => (i < 4 ? (v * w) / width : i < 8 ? (v * h) / height : v)),
  }
}

export function guidedScan({ views, work, interrupt, save, update, clear, warning, remaining }) {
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
  let current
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
    if (discard && views.length) clear()
    else update()
  }
  function cancel() {
    if (!views.length || confirm('Discard all views from this live scan?')) end(true)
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
    if (s.paused) hint.textContent = 'Capture paused. Resume from the same position.'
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
    if (!s?.image || s.started) return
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
    const info = guidance(views, pose)
    drawCoverage(ring, views, 36, pose?.azimuth)
    if (info.target !== null) {
      const a = ((90 - info.target) * Math.PI) / 180
      ring.insertAdjacentHTML(
        'beforeend',
        '<circle cx="' +
          (46 + 35 * Math.sin(a)) +
          '" cy="' +
          (46 - 35 * Math.cos(a)) +
          '" r="4" stroke="#8c6200" stroke-width="2" fill="#ffda72"/>',
      )
    }
    el('guided-count').textContent =
      views.length + (views.length === 1 ? ' view' : ' views') + (info.complete ? ' · Lap covered' : '')
    const suggestion = info.hint.replace('Lap covered. ', '')
    if (!s.paused)
      hint.textContent =
        message || (s.started ? suggestion : 'Tap the subject to pick its color, then start.')
    if (s.started) {
      badge.textContent = Number(canvas.dataset.views) > 0 ? 'Estimated shape' : 'Capturing outlines'
      el('legend').hidden = !Number(canvas.dataset.views)
    }
    finish.disabled = !views.length
    if (!remaining()) {
      hint.textContent = 'Capture full. Tap Done to review your scan.'
      pause.disabled = true
    }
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
    if (!s.started) s.image = image
    const { gray, detail } = visualSample(image)
    const result = await work(
      { mode: 'free', subject: s.subject, image },
      s.started ? [image.data.buffer] : [],
    )
    if (!active()) return
    const estimate = estimateFrame(result, pose)
    const view = { ...result, ...estimate, subject: s.subject }
    const first = views[0]
    let message = estimate.hint
    if (first && (first.width !== view.width || first.height !== view.height))
      message = 'Return the phone to its original orientation.'
    else if (pose.elevation < 0 || pose.elevation > 70)
      message = 'Aim slightly down and keep the sides in view.'
    else if (detail < 1.25) message = 'Hold steady and wait for focus.'
    start.disabled = !!message
    const fresh = !views.some(
      (v) => distance(v.azimuth, pose.azimuth) < 8 && Math.abs(v.elevation - pose.elevation) < 15,
    )
    if (active() && s.started && !s.paused && remaining() && !message && fresh && changed(gray, s.previous)) {
      const photo = await s.reader.encode()
      if (!active()) return
      save(view, photo)
      s.previous = gray
      s.small.push(miniature(view))
      if (views.length >= 4) {
        try {
          const mesh = await work({
            views: s.small,
            options: { radius: 55, height: 110, resolution: 36, tolerance: Math.floor(views.length / 9) },
          })
          if (!active()) return
          s.overlay.setMesh(mesh)
          canvas.dataset.views = String(views.length)
        } catch (error) {
          if (!active()) return
          message = 'Check the outline and keep the subject centered.'
        }
      }
    }
    if (!active()) return
    if (!canvas.hidden) {
      if (message && !estimate.P) s.overlay.clear()
      else s.overlay.draw(view, views)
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
    if (current || views.length) return
    warning()
    const s = (current = { reader: frameReader(), overlay: liveOverlay(canvas), small: [], revision: 0 })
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
