import { segment } from './mask.js'
import { foreground } from './foreground.js'
import { markers } from './mat.js'

export async function decode(url) {
  const img = new Image()
  img.src = url
  try {
    await img.decode()
  } catch {
    throw Error('Unable to read this photo. Try a JPEG or PNG.')
  }
  return img
}

// The mat detector needs the optical center, so preserve the full frame.
// A square center crop makes fixed-camera framing reproducible on a phone.
// Use the same pixels for pose estimation, segmentation, thumbnail and JPEG.
// Only encode accepted views. Reuse one canvas across a live or recorded lap.
export function frameReader() {
  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  function sample(source, mode = 'mat') {
    if (source.data) {
      canvas.width = source.width
      canvas.height = source.height
      ctx.putImageData(new ImageData(source.data, source.width, source.height), 0, 0)
    } else {
      const w = source.videoWidth || source.naturalWidth
      const h = source.videoHeight || source.naturalHeight
      if (!w || !h) throw Error('Wait for the camera to focus, then try again.')
      const square = Math.min(w, h)
      const sw = mode === 'turn' ? square : w
      const sh = mode === 'turn' ? square : h
      // Keep a similar pixel budget for widescreen and portrait video.
      const freeSize = Math.min(sw, sh) / Math.max(sw, sh) < 0.7 ? 640 : 512
      const ratio = (mode === 'mat' ? 960 : mode === 'free' ? freeSize : 768) / Math.max(sw, sh)
      const width = Math.round(sw * ratio),
        height = Math.round(sh * ratio)
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width
        canvas.height = height
      }
      ctx.drawImage(source, (w - sw) / 2, (h - sh) / 2, sw, sh, 0, 0, width, height)
    }
    return ctx.getImageData(0, 0, canvas.width, canvas.height)
  }
  async function encode() {
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.93))
    if (!blob) throw Error('Could not store this frame. Try fewer photos.')
    const thumb = document.createElement('canvas')
    thumb.width = 140
    thumb.height = Math.round((140 * canvas.height) / canvas.width)
    thumb.getContext('2d').drawImage(canvas, 0, 0, thumb.width, thumb.height)
    const thumbnail = thumb.toDataURL('image/jpeg', 0.82)
    thumb.width = 0
    return { blob, thumb: thumbnail }
  }
  return {
    sample,
    encode,
    release() {
      canvas.width = 0
    },
  }
}

export async function prepare(source, mode) {
  const inputURL = source instanceof Blob ? URL.createObjectURL(source) : null
  const reader = frameReader()
  try {
    const image = reader.sample(inputURL ? await decode(inputURL) : source, mode)
    return { image, ...(await reader.encode()) }
  } finally {
    if (inputURL) URL.revokeObjectURL(inputURL)
    reader.release()
  }
}

export function overlay(canvas, image, mask) {
  const { width, height } = image
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width
    canvas.height = height
  }
  const ctx = canvas.getContext('2d')
  if (!mask) return ctx.putImageData(image, 0, 0)
  const out = new ImageData(new Uint8ClampedArray(image.data), width, height)
  const pixels = out.data
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i]) continue
    const edge = !(mask[i - 1] && mask[i + 1] && mask[i - width] && mask[i + width])
    const t = edge ? 0.05 : 0.45
    pixels[i * 4] *= t
    pixels[i * 4 + 1] = pixels[i * 4 + 1] * t + 226 * (1 - t)
    pixels[i * 4 + 2] = pixels[i * 4 + 2] * t + 156 * (1 - t)
  }
  ctx.putImageData(out, 0, 0)
}

export function editPhoto(view, image, save) {
  const el = (id) => document.getElementById(id)
  const dialog = el('editor'),
    canvas = el('paint')
  let mask = view.mask.slice(),
    pick = view.pick,
    tool,
    last
  let crop = null
  const layer = document.createElement('canvas')
  function redraw() {
    if (!crop) return overlay(canvas, image, mask)
    overlay(layer, image, mask)
    const [x, y, w, h] = crop
    // Zoom changes the display only. Brush strokes stay in original pixels.
    const magnification = Math.min(6, Math.ceil(600 / Math.max(w, h)))
    if (canvas.width !== w * magnification || canvas.height !== h * magnification) {
      canvas.width = w * magnification
      canvas.height = h * magnification
    }
    canvas.getContext('2d').drawImage(layer, x, y, w, h, 0, 0, canvas.width, canvas.height)
  }
  setZoom(false)
  function setZoom(zoom) {
    crop = null
    if (zoom) {
      const { width, height } = image
      let left = width,
        right = 0,
        top = height,
        bottom = 0
      for (let i = 0; i < mask.length; i++) {
        if (!mask[i]) continue
        left = Math.min(left, i % width)
        right = Math.max(right, i % width)
        top = Math.min(top, Math.floor(i / width))
        bottom = Math.max(bottom, Math.floor(i / width))
      }
      const x = Math.max(0, left - 24),
        y = Math.max(0, top - 24)
      if (right >= left) crop = [x, y, Math.min(width, right + 25) - x, Math.min(height, bottom + 25) - y]
    }
    el('focus-mask').textContent = crop ? 'Full photo' : 'Zoom to outline'
    redraw()
  }
  el('focus-mask').onclick = () => setZoom(!crop)
  const history = []
  const sensitivity = el('sensitivity')
  sensitivity.value = view.sensitivity ?? 0
  let level = +sensitivity.value
  function keep() {
    history.push({ mask: mask.slice(), pick, level })
    if (history.length > 8) history.shift()
    el('undo').disabled = false
  }
  function recompute(background) {
    keep()
    pick = background
    level = +sensitivity.value
    mask = view.free
      ? foreground(image, { sensitivity: level, subject: view.subject, background: pick })
      : segment(image, view.P, view.markers ? markers : [], level, pick)
    redraw()
  }
  function choose(name) {
    tool = name
    for (const id of ['add', 'erase', 'pick']) el(id).setAttribute('aria-pressed', name === id)
    el('brush-field').hidden = name === 'pick'
    el('pick-tip').hidden = name !== 'pick'
  }
  function coords(e) {
    const box = canvas.getBoundingClientRect()
    const [x, y, w, h] = crop || [0, 0, image.width, image.height]
    return [x + ((e.clientX - box.left) * w) / box.width, y + ((e.clientY - box.top) * h) / box.height]
  }
  function stroke(e) {
    if (!last) return
    const [x, y] = coords(e)
    const r = +el('radius').value
    const n = Math.max(1, Math.ceil((Math.hypot(x - last[0], y - last[1]) / r) * 2))
    for (let k = 1; k <= n; k++) {
      const a = last[0] + ((x - last[0]) * k) / n,
        b = last[1] + ((y - last[1]) * k) / n
      for (let j = Math.max(0, Math.ceil(b - r)); j <= Math.min(b + r, image.height - 1); j++) {
        const dx = Math.sqrt(Math.max(0, r * r - (b - j) ** 2))
        const l = Math.max(0, Math.ceil(a - dx)),
          h = Math.min(image.width, Math.floor(a + dx) + 1)
        if (h > l) mask.fill(tool === 'add' ? 1 : 0, j * image.width + l, j * image.width + h)
      }
    }
    last = [x, y]
    redraw()
  }
  for (const id of ['add', 'erase', 'pick']) el(id).onclick = () => choose(id)
  sensitivity.onchange = () => recompute(pick)
  canvas.onpointerdown = (e) => {
    if (!e.isPrimary) return
    const [x, y] = coords(e)
    if (tool === 'pick') {
      const i = (Math.floor(y) * image.width + Math.floor(x)) * 4
      recompute([...image.data.slice(i, i + 3)])
      return
    }
    canvas.setPointerCapture(e.pointerId)
    keep()
    last = [x, y]
    stroke(e)
  }
  canvas.onpointermove = (e) => {
    if (e.isPrimary) stroke(e)
  }
  canvas.onlostpointercapture =
    canvas.onpointerup =
    canvas.onpointercancel =
      () => {
        last = null
      }
  el('undo').disabled = true
  el('undo').onclick = () => {
    const before = history.pop()
    mask = before.mask
    level = before.level
    sensitivity.value = level
    pick = before.pick
    redraw()
    el('undo').disabled = !history.length
  }
  el('commit').onclick = () => {
    Object.assign(view, { mask, pick, sensitivity: level })
    dialog.close()
    save()
  }
  el('cancel-edit').onclick = () => dialog.close()
  dialog.onclose = () => {
    canvas.onpointerdown =
      canvas.onpointermove =
      canvas.onpointerup =
      canvas.onpointercancel =
      canvas.onlostpointercapture =
        null
    sensitivity.onchange = null
    for (const id of ['add', 'erase', 'pick', 'undo', 'commit', 'cancel-edit', 'focus-mask'])
      el(id).onclick = null
    dialog.onclose = null
    canvas.width = 0
    layer.width = 0
  }
  choose('add')
  dialog.showModal()
}
