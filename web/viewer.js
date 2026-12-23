import * as T from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { dimensions } from './scan.js'

function floorShadow(geometry, span) {
  const pixels = document.createElement('canvas')
  pixels.width = pixels.height = 256
  const ctx = pixels.getContext('2d')
  const points = geometry.attributes.position
  const indices = geometry.index.array
  // Accumulate an overhead silhouette of the lowest layers of the model.
  ctx.translate(128, 128)
  ctx.scale(256 / span, -256 / span)
  ctx.fillStyle = '#281204'
  for (let i = 0; i < indices.length; i += 3) {
    if (points.getZ(indices[i]) > span * 0.17) continue
    ctx.beginPath()
    for (let j = 0; j < 3; j++) ctx.lineTo(points.getX(indices[i + j]), points.getY(indices[i + j]))
    ctx.fill()
  }
  const shadow = document.createElement('canvas')
  shadow.width = shadow.height = 256
  const blur = shadow.getContext('2d')
  blur.filter = 'blur(12px)'
  blur.globalAlpha = 0.42
  blur.drawImage(pixels, 6, -4)
  blur.filter = 'blur(4px)'
  blur.globalAlpha = 0.25
  blur.drawImage(pixels, 0, 0)
  return new T.CanvasTexture(shadow)
}

export function viewer() {
  const el = (id) => document.getElementById(id)
  const canvas = el('model')
  const axes = el('axes').getContext('2d')
  const measure = el('measure')
  const camera = new T.OrthographicCamera(-1, 1, 1, -1, 0.01, 4000)
  camera.up.set(0, 0, 1)
  const scene = new T.Scene()
  scene.fog = new T.Fog(0xf5f5f1, 475, 650)
  const renderer = new T.WebGLRenderer({ canvas, antialias: true, alpha: true })
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2))
  const controls = new OrbitControls(camera, canvas)
  controls.enablePan = false
  controls.maxZoom = 6
  controls.minZoom = 0.45
  controls.zoomSpeed = 0.75
  const light = new T.HemisphereLight(0xfffaf5, 0xffded0, 1.44)
  light.position.set(0, 0, 1)
  scene.add(light)
  function directional(x, y, z, color, power) {
    const lamp = new T.DirectionalLight(color, power)
    lamp.position.set(x, y, z)
    scene.add(lamp)
  }
  directional(-3, -5, 7, 0xfff6ee, 2.1)
  directional(3, 4, 4, 0xffede3, 1.8)
  directional(4, -4, 1, 0xe7efff, 0.46)
  const grid = new T.GridHelper(1400, 140, 0x89918c, 0x9ca29a)
  grid.rotation.x = Math.PI / 2
  grid.material.transparent = true
  grid.material.opacity = 0.25
  grid.material.depthWrite = false
  grid.position.z = -0.25
  scene.add(grid)
  const shadow = new T.Mesh(
    new T.PlaneGeometry(1, 1),
    new T.MeshBasicMaterial({ transparent: true, depthWrite: false, fog: false }),
  )
  scene.add(shadow)
  const clay = new T.MeshStandardMaterial({ color: 0xec743d, roughness: 0.78, metalness: 0.03, fog: false })
  const wire = new T.MeshBasicMaterial({ color: 0xbc491a, wireframe: true, fog: false })
  const model = new T.Mesh(undefined, clay)
  scene.add(model)
  let span = 100,
    height = 100,
    radius = 30,
    scale = 1
  const v = new T.Vector3()
  function drawAxes() {
    axes.clearRect(0, 0, 180, 180)
    axes.font = '600 20px Inter, sans-serif'
    axes.textAlign = 'center'
    axes.textBaseline = 'middle'
    for (const [i, color] of ['#c35941', '#418a69', '#477eaa'].entries()) {
      v.set(0, 0, 0).setComponent(i, 1).applyQuaternion(camera.quaternion.clone().invert())
      axes.beginPath()
      axes.moveTo(90, 96)
      axes.lineTo(90 + v.x * 49, 96 - v.y * 49)
      axes.strokeStyle = axes.fillStyle = color
      axes.lineWidth = 3
      axes.stroke()
      axes.fillText('XYZ'[i], 90 + v.x * 66, 96 - v.y * 66)
    }
  }

  function draw() {
    const w = canvas.clientWidth,
      h = canvas.clientHeight
    if (!w || !h) return
    grid.visible = shadow.visible = camera.position.z > 0
    grid.material.opacity = (w < 590 ? 0.15 : 0.21) * Math.min(1, Math.max(0, camera.position.z / 140))
    renderer.render(scene, camera)
    drawAxes()
    const top = (1 - v.set(0, 0, height).project(camera).y) * h * 0.5
    const bottom = (1 - v.set(0, 0, 0).project(camera).y) * h * 0.5
    const pixels = (bottom - top) / 2
    const x = w / 2 + (radius * w * camera.zoom) / (2 * camera.right) + Math.min(55, w * 0.1)
    measure.hidden = !scale || pixels < 45 || pixels > h * 0.4 || x > w - 36
    measure.style.top = top + 'px'
    measure.style.height = pixels * 2 + 'px'
    measure.style.left = x + 'px'
    measure.firstElementChild.textContent = (height * scale).toFixed(1) + ' mm'
  }
  function resize() {
    const w = canvas.clientWidth,
      h = canvas.clientHeight
    if (!w || !h) return
    renderer.setSize(w, h, false)
    camera.top = span * Math.max(1, w < 590 ? 1.12 : 1, h / (w * 0.92)) * 0.78
    camera.bottom = -camera.top
    camera.right = (camera.top * w) / h
    camera.left = -camera.right
    camera.top -= 0.03 * span
    camera.bottom -= 0.03 * span
    camera.updateProjectionMatrix()
    draw()
  }
  function reset() {
    camera.zoom = 1
    controls.target.set(0, 0, height * 0.5)
    camera.position.set(340, -380, height * 0.5 + (height < span * 0.7 ? 400 : 167))
    controls.update()
    resize()
  }
  function setModel({ positions, indices, doubleSided }, sample = false) {
    const [w, d, h] = dimensions(positions)
    height = h
    span = Math.max(w, d, h)
    radius = Math.max(w, d) / 2
    scale = 1
    const g = new T.BufferGeometry()
    g.setAttribute('position', new T.Float32BufferAttribute(positions, 3))
    g.setIndex(new T.Uint32BufferAttribute(indices, 1))
    g.computeBoundingBox()
    const center = g.boundingBox.getCenter(v)
    g.translate(-center.x, -center.y, -g.boundingBox.min.z)
    g.computeVertexNormals()
    model.geometry.dispose()
    model.geometry = g
    clay.flatShading = sample
    clay.side = doubleSided ? T.DoubleSide : T.FrontSide
    clay.needsUpdate = true
    shadow.material.map?.dispose()
    shadow.material.map = floorShadow(g, span * 2)
    shadow.material.needsUpdate = true
    shadow.scale.set(span * 2, span * 2, 1)
    grid.scale.setScalar(span / 100)
    mode(false)
    reset()
  }
  function mode(wireframe) {
    model.material = wireframe ? wire : clay
    el('wire').setAttribute('aria-pressed', wireframe)
    el('solid').setAttribute('aria-pressed', !wireframe)
    draw()
  }
  function zoom(amount) {
    camera.zoom = T.MathUtils.clamp(camera.zoom * amount, controls.minZoom, controls.maxZoom)
    camera.updateProjectionMatrix()
    draw()
  }
  el('zoom-in').onclick = () => zoom(1.25)
  el('zoom-out').onclick = () => zoom(0.8)
  el('reset').onclick = reset
  el('wire').onclick = () => mode(true)
  el('solid').onclick = () => mode(false)
  el('expand').onclick = () => {
    const expanded = el('stage').classList.toggle('expanded')
    el('expand').title = expanded ? 'Exit expanded view' : 'Expand preview'
    el('expand').setAttribute('aria-pressed', expanded)
    resize()
  }
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && el('stage').classList.contains('expanded')) el('expand').click()
  })
  controls.addEventListener('change', draw)
  new ResizeObserver(resize).observe(canvas)
  return {
    setModel,
    setScale(value) {
      scale = value
      draw()
    },
  }
}
