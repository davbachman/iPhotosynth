import { completeOrbit, distance } from './orbit.js'
import { frameReader, prepare } from './photos.js'
import { turntablePose } from './scan.js'
import { liveOverlay } from './live-overlay.js'
import { previewMesh } from './preview.js'

const el = (id) => document.getElementById(id)
export const liveSupported = window.isSecureContext && !!navigator.mediaDevices?.getUserMedia

export function drawCoverage(svg, views, ticks, current, matchedTicks) {
  const ring = Array.from({ length: ticks }, (_, i) => {
    const a = (i * 360) / ticks
    const filled = matchedTicks
      ? matchedTicks.has(i)
      : views.some((view) => distance(a, view.azimuth) <= Math.max(180 / ticks, 11.5))
    return `<path d="M46 5v9" stroke="${filled ? '#278362' : '#dddeda'}" stroke-width="5" stroke-linecap="round" transform="rotate(${90 - a} 46 46)"/>`
  })
  if (Number.isFinite(current)) {
    ring.push(
      `<circle cx="46" cy="${matchedTicks ? -2 : 10}" r="5.5" fill="#dc501c" stroke="white" stroke-width="1.5" transform="rotate(${90 - current} 46 46)"/>`,
    )
  }
  svg.innerHTML =
    ring.join('') +
    `<text x="46" y="52" text-anchor="middle" font-size="17" font-weight="600" fill="#333">${matchedTicks?.size ?? views.length}</text>`
}

// One candidate in flight. Transfer the pixels to the worker, then encode
// the matching, frozen canvas only if it contributes a usable new angle.
export function orbitReader({ views, work, save }) {
  const reader = frameReader()
  async function inspect(video, active, trackOnly = false) {
    const image = reader.sample(video)
    const angles = trackOnly ? [] : views.map((v) => v.azimuth)
    const candidate = await work({ image, angles, trackOnly }, [image.data.buffer])
    if (candidate.view && active()) {
      const photo = await reader.encode()
      if (active()) save(candidate.view, photo)
    }
    return candidate
  }
  return { inspect, release: reader.release }
}

export function installCamera({ views, mode, remaining, count, work, interrupt, save, update, warning }) {
  const dialog = el('live'),
    video = dialog.querySelector('video')
  const shutter = el('shutter'),
    pause = el('pause-camera'),
    feedback = el('saved')
  const canvas = el('camera-overlay'),
    legend = el('camera-legend'),
    toggle = el('toggle-camera-model')
  let session

  function stop() {
    if (!session) return
    const old = session
    session = null
    clearTimeout(old.timer)
    clearTimeout(old.flash)
    if (old.processing) interrupt()
    old.reader.release()
    old.overlay.dispose()
    old.stream?.getTracks().forEach((track) => track.stop())
    video.srcObject = null
    update()
  }
  function close() {
    stop()
    dialog.close()
  }
  dialog.onclose = () => {
    if (!dialog.open) stop()
  }
  el('done-camera').onclick = close
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && dialog.open) close()
  })
  new ResizeObserver(() => {
    const size = Math.min(video.clientWidth, video.clientHeight)
    el('guide-lines').style.height = size + 'px'
    // frameReader crops only the turntable mode to the center square.
    canvas.style.width = (session?.mat ? video.clientWidth : size) + 'px'
    canvas.style.height = (session?.mat ? video.clientHeight : size) + 'px'
  }).observe(video)

  function draw(s) {
    if (canvas.hidden) return
    if (!s.projection || !s.meshSize) return s.overlay.clear()
    s.overlay.draw(s.projection, views)
  }

  toggle.onclick = () => {
    canvas.hidden = !canvas.hidden
    toggle.setAttribute('aria-pressed', !canvas.hidden)
    toggle.textContent = canvas.hidden ? 'Show model' : 'Hide model'
    draw(session)
    if (!session.mat && !session.complete) status()
  }

  // A turntable has no markers. Show a target for the next fixed step,
  // rather than pretending to track the angle while the object rotates.
  function target() {
    if (!views.length) return null
    const width = views[0].width
    const index = Math.min(views.length, count() - 1)
    return { ...turntablePose(index, count(), width), width, height: width }
  }

  async function rebuild(s) {
    if (views.length < 3) return
    try {
      const mesh = await previewMesh(views, work)
      if (session !== s || !mesh) return
      s.overlay.setMesh(mesh)
      s.meshSize = views.length
      canvas.dataset.views = String(s.meshSize)
      legend.hidden = false
    } catch {
      // Early silhouettes may not yet overlap. Retain the last useful
      // preview and try again when a new camera position is available.
    }
  }

  function controls(s) {
    const locked = !s.ready || s.complete || s.pending || s.saving
    pause.disabled = !!locked
    shutter.disabled = !!locked || !remaining()
  }

  function status(message, angle) {
    const mat = mode() === 'mat'
    const auto = session.auto
    el('live-title').textContent = auto ? 'Auto scan' : mat ? 'Manual capture' : 'Turntable'
    el('shot-label').textContent = mat
      ? views.length + (views.length === 1 ? ' view captured' : ' views captured')
      : views.length + ' / ' + count() + ' photos'
    const hint =
      message ||
      (mat
        ? auto
          ? 'Walk slowly. Keep three markers in view.'
          : 'Tap the shutter or resume auto scan.'
        : (views.length ? 'Rotate ' + 360 / count() + '° clockwise. ' : '') +
          (session.meshSize && !canvas.hidden ? 'Match the next angle shown.' : 'Center the rotation axis.'))
    if (el('camera-hint').textContent !== hint) el('camera-hint').textContent = hint
    el('live-ring').toggleAttribute('hidden', !mat)
    if (mat) drawCoverage(el('live-ring'), views, 24, angle)
    pause.hidden = !mat
    pause.textContent = auto ? 'Pause auto scan' : 'Resume auto scan'
    shutter.hidden = auto
    controls(session)
  }

  function schedule(s, delay = 0) {
    clearTimeout(s.timer)
    if (s.complete || s.processing) return
    if (s.pending || s.auto || (s.mat && s.meshSize)) s.timer = setTimeout(() => capture(s), delay)
  }
  async function capture(s) {
    if (session !== s || s.processing || !remaining()) return
    const automatic = s.auto
    const manual = !!s.pending
    if (!manual && (video.readyState < 2 || video.currentTime === s.lastFrame)) {
      schedule(s, 100)
      return
    }
    s.lastFrame = video.currentTime
    const revision = s.revision
    const active = () => session === s && dialog.open && revision === s.revision
    const start = performance.now()
    s.processing = true
    s.pending = false
    s.saving = manual
    controls(s)
    try {
      let hint, azimuth
      if (!manual) {
        const frame = await s.reader.inspect(video, active, !automatic)
        if (!active()) return
        s.projection = frame.pose
        hint = frame.hint
        azimuth = frame.azimuth
        if (!automatic) {
          draw(s)
          status(hint, azimuth)
          return
        }
      } else {
        const { image, ...photo } = await prepare(video, mode())
        if (!active()) return
        const view = await work({ image, index: views.length, mode: mode(), count: count() }, [
          image.data.buffer,
        ])
        if (!active()) return
        save(view, photo)
        s.projection = s.mat ? view : target()
        azimuth = view.azimuth
      }
      if (!hint) {
        feedback.hidden = false
        clearTimeout(s.flash)
        s.flash = setTimeout(() => {
          feedback.hidden = true
        }, 650)
        await rebuild(s)
        if (!active()) return
      }
      draw(s)
      if (!hint && (!remaining() || (automatic && completeOrbit(views)))) {
        s.complete = true
        status('Lap complete. Opening photo review…', azimuth)
        s.timer = setTimeout(close, 800)
        return
      }
      status(hint, azimuth)
    } catch (error) {
      if (!active()) return
      if (automatic) s.auto = false
      if (s.mat) {
        s.projection = null
        s.overlay.clear()
      }
      status(error.message)
    } finally {
      s.processing = false
      s.saving = false
      if (session === s) {
        controls(s)
        if (!s.complete) schedule(s, s.pending ? 0 : Math.max(40, 200 - (performance.now() - start)))
      }
    }
  }

  shutter.onclick = () => {
    // The worker may be tracking the mat while auto capture is paused.
    // Finish that request before sending a manual shot to the same worker.
    session.pending = true
    controls(session)
    schedule(session)
  }
  pause.onclick = () => {
    const s = session
    s.revision++
    clearTimeout(s.timer)
    s.auto = !s.auto
    status()
    schedule(s)
  }

  return async function openCamera() {
    if (session) return
    const s = (session = {
      reader: orbitReader({ views, work, save }),
      overlay: liveOverlay(canvas),
      mat: mode() === 'mat',
      auto: mode() === 'mat',
      revision: 0,
      ready: false,
      processing: false,
    })
    dialog.classList.toggle('turn', !s.mat)
    canvas.hidden = false
    canvas.dataset.views = '0'
    legend.hidden = true
    toggle.setAttribute('aria-pressed', 'true')
    toggle.textContent = 'Hide model'
    feedback.hidden = true
    el('guide-lines').hidden = mode() === 'mat'
    status('Opening camera…')
    dialog.showModal()
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1440 } },
        audio: false,
      })
      if (s !== session || !dialog.open) {
        stream.getTracks().forEach((track) => track.stop())
        return
      }
      s.stream = stream
      stream.getVideoTracks()[0].onended = () => {
        if (s === session) {
          close()
          warning('Camera interrupted. Reopen it to continue the scan.')
        }
      }
      video.srcObject = stream
      await video.play()
      if (s !== session || !dialog.open) return
      if (views.length >= 3) {
        s.processing = true
        await rebuild(s)
        if (s !== session || !dialog.open) return
        s.processing = false
        if (!s.mat) {
          s.projection = target()
          draw(s)
        }
      }
      s.ready = true
      status()
      if (s.auto) schedule(s)
    } catch {
      if (s !== session) return
      close()
      warning('Camera unavailable. Allow camera access in your browser or use a recording or photos.')
    }
  }
}
