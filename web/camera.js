import { completeOrbit, distance } from './orbit.js'
import { frameReader, prepare } from './photos.js'

const el = (id) => document.getElementById(id)
export const liveSupported = window.isSecureContext && !!navigator.mediaDevices?.getUserMedia

export function drawCoverage(svg, views, ticks, current) {
  const ring = Array.from({ length: ticks }, (_, i) => {
    const a = (i * 360) / ticks
    const filled = views.some((view) => distance(a, view.azimuth) <= Math.max(180 / ticks, 11.5))
    return `<path d="M46 5v9" stroke="${filled ? '#278362' : '#dddeda'}" stroke-width="5" stroke-linecap="round" transform="rotate(${90 - a} 46 46)"/>`
  })
  if (Number.isFinite(current)) {
    ring.push(
      `<circle cx="46" cy="10" r="5.5" fill="#dc501c" stroke="white" stroke-width="1.5" transform="rotate(${90 - current} 46 46)"/>`,
    )
  }
  svg.innerHTML =
    ring.join('') +
    `<text x="46" y="52" text-anchor="middle" font-size="17" font-weight="600" fill="#333">${views.length}</text>`
}

// One candidate in flight. Transfer the pixels to the worker, then encode
// the matching, frozen canvas only if it contributes a usable new angle.
export function orbitReader({ views, work, save }) {
  const reader = frameReader()
  async function inspect(video, active) {
    const image = reader.sample(video)
    const angles = views.map((v) => v.azimuth)
    const candidate = await work({ image, angles }, [image.data.buffer])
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
  let session

  function stop() {
    if (!session) return
    const old = session
    session = null
    clearTimeout(old.timer)
    clearTimeout(old.flash)
    if (old.processing) interrupt()
    old.reader.release()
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
    el('guide-lines').style.height = Math.min(video.clientWidth, video.clientHeight) + 'px'
  }).observe(video)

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
        : (views.length ? 'Rotate ' + 360 / count() + '° clockwise. ' : '') + 'Center the rotation axis.')
    if (el('camera-hint').textContent !== hint) el('camera-hint').textContent = hint
    el('live-ring').hidden = !mat
    if (mat) drawCoverage(el('live-ring'), views, 24, angle)
    pause.hidden = !mat
    pause.disabled = !session.ready || (!auto && session.processing)
    pause.textContent = auto ? 'Pause auto scan' : 'Resume auto scan'
    shutter.hidden = auto
    shutter.disabled = !session.ready || session.processing || !remaining()
  }

  function schedule(s, delay = 0) {
    clearTimeout(s.timer)
    s.timer = setTimeout(() => capture(s, true), delay)
  }
  async function capture(s, automatic) {
    if (session !== s || s.auto !== automatic || s.processing || !remaining()) return
    if (automatic && (video.readyState < 2 || video.currentTime === s.lastFrame)) {
      schedule(s, 100)
      return
    }
    s.lastFrame = video.currentTime
    const revision = s.revision
    const active = () => session === s && dialog.open && revision === s.revision
    const start = performance.now()
    s.processing = true
    shutter.disabled = true
    if (!automatic) pause.disabled = true
    try {
      let hint, azimuth
      if (automatic) {
        const frame = await s.reader.inspect(video, active)
        if (!active()) return
        hint = frame.hint
        azimuth = frame.azimuth
      } else {
        const { image, ...photo } = await prepare(video, mode())
        if (!active()) return
        const view = await work({ image, index: views.length, mode: mode(), count: count() }, [
          image.data.buffer,
        ])
        if (!active()) return
        save(view, photo)
      }
      if (!hint) {
        feedback.hidden = false
        clearTimeout(s.flash)
        s.flash = setTimeout(() => {
          feedback.hidden = true
        }, 650)
        if (!remaining() || (automatic && completeOrbit(views))) {
          close()
          return
        }
      }
      status(hint, azimuth)
    } catch (error) {
      if (!active()) return
      if (automatic) s.auto = false
      status(error.message)
    } finally {
      s.processing = false
      if (session === s) {
        shutter.disabled = !remaining()
        pause.disabled = false
        if (s.auto) schedule(s, Math.max(40, 200 - (performance.now() - start)))
      }
    }
  }

  shutter.onclick = () => capture(session, false)
  pause.onclick = () => {
    const s = session
    s.revision++
    clearTimeout(s.timer)
    s.auto = !s.auto
    status()
    if (s.auto && !s.processing) schedule(s)
  }

  return async function openCamera() {
    if (session) return
    const s = (session = {
      reader: orbitReader({ views, work, save }),
      auto: mode() === 'mat',
      revision: 0,
      ready: false,
      processing: false,
    })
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
