import { installCamera, liveSupported, drawCoverage, orbitReader } from './camera.js'
import { sampleClip } from './clip.js'
import { completeOrbit } from './orbit.js'
import { loadIcons } from './icons.js'
import { viewer } from './viewer.js'
import rabbit from './rabbit.json' with { type: 'json' }
import { diameter, locate, retry } from './freehand.js'
import { track } from './tracking.js'
import { coversPasses } from './pairs.js'
import { flowerModel, flowerPhoto } from './flower-example.js'
import { diagram } from './diagram.js'
import { largestGap, dimensions, turntablePose } from './scan.js'
import { prepare, editPhoto, decode, overlay } from './photos.js'
import { toSTL } from './hull.js'
import { estimateFrame } from './live-geometry.js'
import { canGuide, guidedScan } from './guided.js'
import { maxPasses, perPass, passesOf, nextPass, passName } from './passes.js'
import { previewViews } from './preview.js'
import { setupOffline } from './offline.js'

const el = (id) => document.getElementById(id)
const show = (id, visible) => {
  el(id).toggleAttribute('hidden', !visible)
}
const set = (id, text) => {
  el(id).textContent = text
}
const views = []
let mode = 'mat',
  selected = 0,
  selectedImage,
  preview,
  result,
  worker,
  cancelJob,
  sample = false,
  showMask = true
const count = () => (mode === 'free' ? maxPasses * perPass : mode === 'mat' ? 32 : Number(el('steps').value))
const remaining = () => count() - views.length
const valid = (v) => v.mask.some(Boolean)
const busy = el('busy')
let controller, alignment, subject
let picking = false
loadIcons()
if (import.meta.env.PROD && window.isSecureContext) setupOffline()
const phoneURL = document.querySelector('meta[name="phone-url"]')?.content
if (phoneURL) {
  show('phone', true)
  el('address').href = phoneURL
  set('address', phoneURL)
  el('qr').src = './phone.svg'
  el('phone').onclick = () => el('connect').showModal()
  el('close-connect').onclick = () => el('connect').close()
}

function warning(message = '') {
  set('error', message)
  show('error', message)
  if (message) el('error').scrollIntoView({ block: 'nearest' })
}

function selectMode(method) {
  mode = method
  const mat = mode === 'mat'
  const free = mode === 'free'
  set(
    'capture-label',
    free ? 'Record scan' : !mat ? 'Use camera' : liveSupported ? 'Auto scan' : 'Record scan',
  )
  el('capture').classList.toggle('free', free)
  show('alternate', mat)
  show('from-video', free)
  show('live-scan', free && canGuide)
  el('camera').className = free && canGuide ? 'secondary' : 'primary'
  if (free && canGuide)
    set(
      'free-instructions',
      'Circle the bloom with Live scan. Raise the phone for the top, then aim up from below for the underside. Each pass adds to one model.',
    )
  show('camera', true)
  show('import', true)
  el('live-scan').lastElementChild.textContent = 'Live scan'
  el('from-video').lastElementChild.textContent = 'Choose video'
  el('import').lastElementChild.textContent = 'Import photos'
  show('pick-subject', free)
  show('surface', free)
  if (free || !liveSupported) el('orbit-video').setAttribute('capture', 'environment')
  else el('orbit-video').removeAttribute('capture')
  set('alternate', liveSupported ? 'Scan from video' : 'Take a single photo')
  set(
    'mat-instructions',
    liveSupported
      ? 'Center the object on the mat. Walk slowly around it and the camera will save new angles automatically.'
      : 'Record one slow lap around the object in 20–30 seconds. Keep the printed mat in view. Frames are selected automatically.',
  )
  for (const id of ['mat', 'free', 'turn']) {
    el(id).setAttribute('aria-pressed', id === mode)
    show(id + '-info', id === mode)
  }
  el('diagram').innerHTML = diagram(mat, free)
  reference()
}

function reference() {
  set('model-name', mode === 'free' ? 'Sample bloom' : 'Sample model')
  preview?.setModel(mode === 'free' ? flowerModel() : rabbit, true)
}
el('mat').onclick = () => selectMode('mat')
el('free').onclick = () => selectMode('free')
el('turn').onclick = () => selectMode('turn')
el('guide').onclick = () => el('help').showModal()
el('dismiss').onclick = () => el('help').close()

// One task at a time limits memory on mobile. Terminating the worker also
// interrupts an in-progress voxel reconstruction.
function work(request, transfer = []) {
  worker ??= new Worker(new URL('./worker.js', import.meta.url), { type: 'module' })
  return new Promise((resolve, reject) => {
    cancelJob = () => reject(new DOMException('Canceled', 'AbortError'))
    worker.onmessage = ({ data }) => {
      if (data.done) return progress(data.done, data.total)
      if (data.error) reject(Error(data.error))
      else resolve(data.result)
    }
    worker.onerror = () => {
      worker.terminate()
      worker = null
      reject(Error('The scanner stopped. Try standard detail or fewer photos.'))
    }
    worker.postMessage(request, transfer)
  }).finally(() => {
    cancelJob = null
  })
}
const progress = (done, total) => {
  busy.querySelector('progress').value = done / total
}
let canceled = false
function stage(message, waiting = false) {
  set('task', message)
  if (waiting) busy.querySelector('progress').removeAttribute('value')
  else progress(0, 1)
}
function start(message) {
  warning()
  canceled = false
  stage(message)
  busy.showModal()
}
el('stop').onclick = busy.oncancel = (e) => {
  e.preventDefault()
  canceled = true
  controller?.abort()
  interrupt()
}
function interrupt() {
  cancelJob?.()
  worker?.terminate()
  worker = null
}

function coverage() {
  const free = mode === 'free'
  show('coverage', !free)
  if (free) {
    const usable = views.filter(valid).length
    const missing = views.length - usable
    const ready = usable >= 8
    el('build').disabled = !ready
    set('progress-title', ready ? 'Check the green outlines' : 'More views needed')
    set(
      'progress-hint',
      missing
        ? (missing === 1 ? 'One missing outline.' : missing + ' missing outlines.') +
            ' Edit marked views or they’ll be skipped.'
        : ready
          ? 'Build to align the photos. Keep the subject still across all passes.'
          : 'Use at least 8 views. A full video gives better coverage.',
    )
    return
  }
  const mat = mode === 'mat'
  const { gap } = largestGap(views)
  const ready = mat ? views.length >= 6 && gap <= 95 : !remaining()
  const missing = views.filter((v) => !valid(v)).length
  drawCoverage(el('coverage'), views, mat ? 24 : count())
  const prompt = ready
    ? 'Ready to build'
    : mat
      ? 'Move around the object'
      : 'Rotate ' + 360 / count() + '° clockwise'
  set('progress-title', missing ? 'Outline missing' : prompt)
  set(
    'progress-hint',
    missing
      ? 'Edit the marked photos or retake them.'
      : mat
        ? gap > 70
          ? remaining()
            ? 'Add views in the biggest gap on the ring.'
            : 'Replace duplicate angles to cover the biggest gap.'
          : 'Check the green outlines before building.'
        : ready
          ? 'Check each outline and the photo order.'
          : remaining() + ' more photos to complete the turn.',
  )
  el('build').disabled = !ready || !!missing
}

function update() {
  const reviewing = views.length && !result
  show('setup', !views.length)
  show('review', reviewing)
  show('capture', remaining() > 0 && !result && !sample)
  if (mode === 'free') {
    const live = views[0]?.live
    const another = !live && nextPass(views) !== undefined
    show('capture', remaining() > 0 && !result && !sample && (another || (live && canGuide)))
    show('live-scan', canGuide && (!views.length || live))
    show('camera', another)
    show('from-video', another)
    show('import', another)
    el('live-scan').lastElementChild.textContent = views.length ? 'Continue live scan' : 'Live scan'
    el('from-video').lastElementChild.textContent = views.length ? 'Add video' : 'Choose video'
    el('import').lastElementChild.textContent = views.length ? 'Add photo pass' : 'Import photos'
    set('capture-label', views.length ? 'Record pass' : 'Record scan')
  }
  show('build-tools', reviewing)
  show('estimate', false)
  show('selected', reviewing)
  show('viewport', !reviewing)
  show('example', !views.length)
  show('remove', !sample)
  show('finish', result)
  if (!reviewing) return
  set('source', (sample ? 'Sample · ' : '') + { mat: 'Scan mat', free: 'Freehand', turn: 'Turntable' }[mode])
  set(
    'counter',
    sample || mode === 'free' ? views.length + ' photos' : views.length + ' / ' + count() + ' photos',
  )
  const passes = passesOf(views)
  const showPasses = mode === 'free' && !sample && (views[0].live || passes.length > 1)
  show('pass-bar', showPasses)
  show('drop-pass', showPasses && passes.length > 1)
  const groups = el('pass-list')
  groups.replaceChildren()
  if (showPasses) {
    for (const pass of passes) {
      const group = views.filter((v) => v.pass === pass)
      const button = document.createElement('button')
      button.textContent = passName(group[0]) + ' · ' + group.length
      button.dataset.pass = pass
      button.onclick = () => select(views.indexOf(group.find(valid) ?? group[0]))
      groups.append(button)
    }
  }
  const strip = el('strip')
  strip.replaceChildren()
  for (const [i, view] of views.entries()) {
    if (mode === 'turn') Object.assign(view, turntablePose(i, count(), view.width))
    const button = document.createElement('button')
    button.title = 'Review photo ' + (i + 1)
    const img = new Image()
    img.src = view.thumb
    img.alt = button.title
    const label = document.createElement('b')
    label.textContent = i + 1
    if (!valid(view)) {
      label.className = 'invalid'
      label.textContent += ' !'
    }
    button.append(img, label)
    button.onclick = () => select(i)
    strip.append(button)
  }
  set(
    'hint',
    mode === 'free'
      ? !sample && !views[0].live && nextPass(views) !== undefined
        ? 'Start the next pass at the same height, then move gradually up or down. Keep the same lens and orientation.'
        : 'Pick color updates all outlines. Edit individual photos last.'
      : sample
        ? 'Rendered test views of the sample rabbit.'
        : mode === 'turn'
          ? 'Ordered clockwise. Retake in sequence if you remove a photo.'
          : 'Select a photo to review its outline.',
  )
  coverage()
  select(Math.min(views.length - 1, selected))
}
async function select(i) {
  if (picking) pickColor(false)
  selected = i
  const view = views[i]
  for (const button of el('pass-list').children)
    button.setAttribute('aria-pressed', Number(button.dataset.pass) === view.pass)
  const strip = el('strip')
  Array.from(strip.children).forEach((b, j) => b.setAttribute('aria-pressed', i === j))
  const chosen = strip.children[i]
  const box = chosen.getBoundingClientRect(),
    parent = strip.getBoundingClientRect()
  if (box.top < parent.top || box.bottom > parent.bottom) strip.scrollTop += box.top - parent.top - 5
  if (box.left < parent.left || box.right > parent.right) strip.scrollLeft += box.left - parent.left - 5
  set(
    'frame-label',
    'Photo ' +
      (i + 1) +
      (mode === 'free'
        ? view.live || passesOf(views).length > 1
          ? ' · ' + passName(view)
          : ''
        : view.markers
          ? ' · ' + view.markers + ' markers'
          : ' · ' + (i * 360) / count() + '°'),
  )
  el('edit').disabled = el('pick-subject').disabled = true
  selectedImage = null
  try {
    const img = await decode(view.url)
    if (view !== views[selected]) return
    const canvas = el('photo')
    canvas.width = view.width
    canvas.height = view.height
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    ctx.drawImage(img, 0, 0)
    selectedImage = ctx.getImageData(0, 0, view.width, view.height)
    overlay(canvas, selectedImage, showMask ? view.mask : null)
    el('edit').disabled = el('pick-subject').disabled = false
  } catch (e) {
    if (view === views[selected]) warning(e.message)
  }
}
el('edit').onclick = () =>
  editPhoto(views[selected], selectedImage, () => {
    views[selected].edited = true
    update()
  })
el('toggle-mask').onclick = () => {
  showMask = !showMask
  el('toggle-mask').lastElementChild.textContent = showMask ? 'Hide overlay' : 'Show overlay'
  if (selectedImage) overlay(el('photo'), selectedImage, showMask ? views[selected].mask : null)
}

function pickColor(active) {
  picking = active
  el('photo').classList.toggle('picking', active)
  el('pick-subject').setAttribute('aria-pressed', active)
  el('pick-subject').lastElementChild.textContent = active ? 'Cancel' : 'Pick color'
  el('toggle-mask').disabled = el('edit').disabled = active
  set('frame-label', active ? 'Tap the subject' : 'Photo ' + (selected + 1))
  if (selectedImage) overlay(el('photo'), selectedImage, !active && showMask ? views[selected].mask : null)
}
el('pick-subject').onclick = () => pickColor(!picking)
el('photo').onclick = async (e) => {
  if (!picking || !selectedImage) return
  const box = el('photo').getBoundingClientRect()
  const { width, height, data } = selectedImage
  const x = Math.min(width - 1, Math.floor(((e.clientX - box.left) * width) / box.width))
  const y = Math.min(height - 1, Math.floor(((e.clientY - box.top) * height) / box.height))
  const k = 4 * (y * width + x)
  const picked = [...data.subarray(k, k + 3)]
  pickColor(false)
  if (views.some((v) => v.edited) && !confirm('Replace hand-edited outlines with the new color selection?'))
    return
  start('Updating outlines')
  const masks = []
  try {
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    for (const [i, view] of views.entries()) {
      ctx.drawImage(await decode(view.url), 0, 0)
      const image = ctx.getImageData(0, 0, width, height)
      if (canceled) return
      const { mask } = await work({ image, mode, subject: picked }, [image.data.buffer])
      masks.push(mask)
      progress(i + 1, views.length)
    }
    if (!masks[selected].some(Boolean))
      throw Error('Color not found. Try picking a different part of the subject.')
    subject = picked
    views.forEach((v, i) =>
      Object.assign(v, { subject, mask: masks[i], edited: false, pick: null, sensitivity: 0 }),
    )
    showMask = true
    el('toggle-mask').lastElementChild.textContent = 'Hide overlay'
  } catch (error) {
    if (!canceled) warning(error.message)
  } finally {
    busy.close()
    update()
  }
}

function clear() {
  if (picking) pickColor(false)
  alignment = subject = null
  for (const view of views) URL.revokeObjectURL(view.url)
  views.length = 0
  sample = false
  showMask = true
  el('toggle-mask').lastElementChild.textContent = 'Hide overlay'
  worker?.terminate()
  worker = null
  selected = 0
  selectedImage = result = null
  el('strip').replaceChildren()
  el('photo').width = 0
  warning()
  update()
  reference()
}
el('clear').onclick = el('again').onclick = () => {
  if (sample || confirm('Clear these photos and the current model? Save any STL you need first.')) clear()
}
el('remove').onclick = () => {
  if (mode === 'turn' && selected !== views.length - 1) {
    if (!confirm('This will also remove all later angles so you can retake them in order. Continue?')) return
  }
  alignment = null
  for (const view of views.splice(selected, mode === 'turn' ? views.length : 1)) URL.revokeObjectURL(view.url)
  if (!views.length) clear()
  else update()
}

function rollback(initial) {
  for (const v of views.splice(initial)) URL.revokeObjectURL(v.url)
  alignment = null
  selected = Math.max(0, views.length - 1)
  if (!views.length) clear()
  else update()
}
el('drop-pass').onclick = () => {
  const view = views[selected]
  if (!confirm('Remove all photos from ' + passName(view) + '? The other views will stay.')) return
  for (let i = views.length - 1; i >= 0; i--) {
    if (views[i].pass === view.pass) URL.revokeObjectURL(views.splice(i, 1)[0].url)
  }
  alignment = null
  selected = Math.max(0, views.findIndex(valid))
  warning()
  update()
}

async function addPhoto(source, pass = 0) {
  const { image, blob, thumb } = await prepare(source, mode)
  if (canceled) return
  if (mode === 'free' && views.length && (views[0].width !== image.width || views[0].height !== image.height))
    throw Error('Use a single orientation and aspect ratio for all photos.')
  const view = await work({ image, subject, index: views.length, mode, count: count() }, [image.data.buffer])
  if (canceled) return
  save({ ...view, pass }, { blob, thumb })
}
function save(view, { blob, thumb }) {
  selected = views.length
  alignment = null
  views.push({ subject, ...view, blob, url: URL.createObjectURL(blob), thumb })
}

async function collect(files, example = false) {
  start(example ? 'Preparing sample' : 'Reading photos')
  const failures = []
  const pass = mode === 'free' ? nextPass(views) : 0
  const initial = views.length
  const n = example
    ? mode === 'free'
      ? 36
      : mode === 'mat'
        ? 16
        : count()
    : Math.min(files.length, mode === 'free' ? perPass : remaining())
  try {
    if (example) sample = true
    const render = example && mode !== 'free' ? (await import('./example.js')).examplePhoto : null
    for (let i = 0; i < n && !canceled; i++) {
      set('task', `Reading photo ${i + 1} of ${n}`)
      try {
        const source = !example
          ? files[i]
          : mode === 'free'
            ? flowerPhoto(i, n)
            : render(i, n, mode === 'mat')
        await addPhoto(source, pass)
      } catch (e) {
        if (canceled) break
        failures.push(e.message)
        if (mode === 'turn') break
      }
      progress(i + 1, n)
    }
    if (example && (canceled || failures.length)) clear()
    else if (mode === 'free' && canceled) rollback(initial)
  } catch (e) {
    if (example) clear()
    failures.push(e.message)
  } finally {
    busy.close()
    update()
  }
  if (failures.length)
    warning(
      (mode === 'turn' ? 'Stopped at the first unreadable angle. ' : failures.length + ' skipped. ') +
        failures[0],
    )
  else if (!example && files.length > n) warning('Only the first ' + n + ' selected photos fit in this pass.')
}
el('files').onchange = el('native').onchange = (e) => {
  const files = [...e.target.files]
  e.target.value = ''
  if (files.length) collect(files)
}
el('import').onclick = () => el('files').click()
el('example').onclick = () => collect([], true)

const openCamera = installCamera({
  views,
  mode: () => mode,
  remaining,
  count,
  work,
  interrupt,
  save,
  update,
  warning,
})
el('live-scan').onclick = guidedScan({ views, work, interrupt, save, update, rollback, warning, remaining })
el('from-video').onclick = () => el('saved-video').click()
el('camera').onclick = () => {
  warning()
  canceled = false
  if (mode === 'free') return el('orbit-video').click()
  if (liveSupported) return openCamera()
  el(mode === 'mat' ? 'orbit-video' : 'native').click()
}
el('alternate').onclick = () => el(liveSupported ? 'orbit-video' : 'native').click()

el('saved-video').onchange = el('orbit-video').onchange = async (e) => {
  const [file] = e.target.files
  e.target.value = ''
  if (!file || mode === 'turn' || !remaining()) return
  const free = mode === 'free'
  const pass = free ? nextPass(views) : 0
  if (pass === undefined) return
  start(free ? 'Selecting frames' : 'Finding clear views')
  const reader = free ? null : orbitReader({ views, work, save })
  controller = new AbortController()
  const initial = views.length
  let issue = ''
  show('clip-status', true)
  set('clip-status', 'Reading recording…')
  try {
    await sampleClip(file, {
      signal: controller.signal,
      samples: free ? perPass : undefined,
      async onFrame(video, time, duration) {
        if (free) {
          await addPhoto(video, pass)
          progress(time, duration)
          set('clip-status', views.length - initial + ' of ' + perPass + ' frames')
          return !remaining()
        }
        const candidate = await reader.inspect(video, () => !canceled)
        progress(time, duration)
        set('clip-status', views.length - initial + ' new views saved')
        if (candidate.hint) issue = candidate.hint
        return !remaining() || (views.length > initial && completeOrbit(views))
      },
    })
    if (free && views.length === initial) issue = 'No frames found. Try a different recording.'
    else if (initial === views.length)
      issue = 'No new views found. ' + (issue || 'Keep three markers in view and walk slowly.')
    else issue = ''
  } catch (error) {
    issue = error.message
  } finally {
    if (free && (canceled || issue)) rollback(initial)
    reader?.release()
    controller = null
    show('clip-status', false)
    busy.close()
    update()
  }
  if (!canceled && issue) warning(issue)
}

let scale = 1
function useSpan() {
  return mode === 'free' && el('dimension').value === 'span'
}
function chooseDimension() {
  set('size-label', useSpan() ? 'Widest span' : 'Model height')
  el('height').value = ''
  setScale()
}
el('dimension').onchange = chooseDimension
function setScale() {
  const {
    size: [x, y, h],
  } = result
  const input = el('height')
  const ok = input.checkValidity()
  el('save').disabled = el('share').disabled = !ok
  if (!ok) {
    set('dim-x', '—')
    set('dim-y', '—')
    set('dim-z', '—')
    preview?.setScale(0)
    return
  }
  scale = input.valueAsNumber / (useSpan() ? result.span : h)
  set('dim-z', (h * scale).toFixed(1) + ' mm')
  set('dim-x', (x * scale).toFixed(1) + ' mm')
  set('dim-y', (y * scale).toFixed(1) + ' mm')
  preview?.setScale(scale)
}
el('height').oninput = setScale
el('build').onclick = () => buildModel(false)
el('estimate').onclick = () => buildModel(true)
async function buildModel(estimated) {
  if (picking) pickColor(false)
  start('Building 3D model')
  try {
    const options = {
      resolution: +el('quality').value,
      radius: 55,
      height: 110,
      tolerance: views.length >= 12 ? 1 : 0,
      adaptive: mode === 'mat',
    }
    let frames
    if (estimated) {
      // Only offer this after a failed alignment on a sensor-guided lap.
      // Refit projections to any edited silhouettes before rebuilding.
      const guessed = views.map((v) => ({ ...v, ...estimateFrame(v, v) })).filter((v) => !v.hint)
      if (passesOf(guessed).length !== passesOf(views).length)
        throw Error('Check outlines in each pass before building.')
      frames = previewViews(guessed, 48).map(({ P, mask, width, height }) => ({ P, mask, width, height }))
      if (frames.length < 8) throw Error('Too few complete outlines. Edit the marked views and try again.')
      options.tolerance = Math.floor(frames.length / 9)
    } else if (mode === 'free') {
      controller = new AbortController()
      try {
        alignment ??= await track(views, { signal: controller.signal, work, stage, progress })
      } catch (error) {
        if (error.name === 'AbortError') throw error
        console.warn(error)
        if (views.every((v) => v.live) && largestGap(views).gap <= 70) show('estimate', true)
        if (error.code === 'PASS_ALIGNMENT') throw error
        throw Error(
          error.message.startsWith('COLMAP:') || error.message === retry
            ? retry
            : 'Could not start camera tracking. Check the connection to the app and try a current Safari or Chrome browser.',
        )
      }
      const { chosen, surface, underside } = locate(views, alignment)
      if (!coversPasses(views, alignment.images, chosen))
        throw Error('Check the outlines in each pass or remove the affected pass and try again.')
      if (el('refine').checked) {
        options.surface = surface
        options.underside = underside
      }
      frames = chosen.map(({ i, P }) => {
        const { mask, width, height } = views[i]
        return { P, mask, width, height }
      })
      options.tolerance = Math.floor(frames.length / 10)
      stage('Building from ' + frames.length + ' angles')
    } else {
      frames = views.map(({ P, width, height, mask }) => ({ P, width, height, mask }))
    }
    const mesh = await work({ views: frames, options })
    const size = dimensions(mesh.positions)
    set('model-name', estimated ? 'Approximate model' : sample ? 'Sample reconstruction' : 'Scan preview')
    set('faces', (mesh.indices.length / 3).toLocaleString())
    set('size', ((84 + (50 * mesh.indices.length) / 3) / 1e6).toFixed(1) + ' MB')
    set(
      'scale-hint',
      mode === 'mat'
        ? 'Check the estimated height against your object. Adjusting it scales all three axes.'
        : mode === 'free'
          ? (sample ? 'The sample bloom spans about 94 mm. ' : '') +
            'Enter the widest horizontal distance across the subject or its height. This sets all three dimensions.'
          : 'Enter the measured height of your object. Turntable photos give proportions only.',
    )
    set(
      'quality-note',
      mode === 'free'
        ? 'Built from ' +
            frames.length +
            ' angles' +
            (passesOf(views).length > 1 ? ' across ' + passesOf(views).length + ' passes' : '') +
            '. Thin petals and gaps can merge. Check the shape and supports in your slicer.'
        : 'Check the base, supports and dimensions in your slicer. Hidden recesses can fill in.',
    )
    if (estimated)
      set(
        'quality-note',
        'Approximate shape from ' +
          frames.length +
          ' views using phone orientation and outlines. Camera alignment failed. Check proportions carefully before printing.',
      )
    if (mesh.refined || mesh.refinedBelow) {
      const side =
        mesh.refined && mesh.refinedBelow ? 'Top and underside' : mesh.refined ? 'Top' : 'Underside'
      set('quality-note', side + ' refined from tracked points. ' + el('quality-note').textContent)
    }
    show('share', !!navigator.canShare?.({ files: [new File(['test'], 'test.stl', { type: 'model/stl' })] }))
    show('axis', mode === 'free')
    show('show-height', mode === 'free')
    el('dimension').value = 'span'
    set('size-label', useSpan() ? 'Widest span' : 'Model height')
    el('height').value = mode === 'mat' ? size[2].toFixed(2) : ''
    el('height').placeholder = 'Required'
    result = { ...mesh, size, span: mode === 'free' ? diameter(mesh.positions) : null }
    update()
    preview?.setModel(mesh)
    setScale()
    window.scrollTo(0, 0)
    document.querySelector('aside').scrollTop = 0
  } catch (e) {
    if (!canceled) warning(e.message)
  } finally {
    busy.close()
    controller = null
    worker?.terminate()
    worker = null
  }
}
el('back').onclick = () => {
  result = null
  el('stage').classList.remove('expanded')
  update()
  warning()
}
function stl() {
  const data = toSTL(result.positions, result.indices, scale)
  return new File(
    [data],
    sample ? (mode === 'free' ? 'sample-bloom.stl' : 'sample-rabbit.stl') : 'iphotosynth.stl',
    { type: 'model/stl' },
  )
}
el('save').onclick = () => {
  const file = stl(),
    link = document.createElement('a')
  link.href = URL.createObjectURL(file)
  link.download = file.name
  document.body.append(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(link.href), 60000)
}
el('share').onclick = async () => {
  try {
    await navigator.share({ files: [stl()] })
  } catch (e) {
    if (e.name !== 'AbortError') warning('Sharing failed. Use Download STL to save the file.')
  }
}
window.addEventListener('hashchange', () => {
  if (location.hash === '#free' && !views.length && !document.querySelector('dialog[open]'))
    selectMode('free')
})
selectMode(location.hash === '#free' || new URLSearchParams(location.search).has('field') ? 'free' : 'mat')
try {
  preview = viewer()
  reference()
} catch (e) {
  console.warn('3D preview unavailable', e)
  show('no-webgl', true)
  for (const control of document.querySelectorAll('.toolbar,#measure,#axes,#model')) control.hidden = true
}
