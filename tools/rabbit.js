// Original demonstration sculpture. Bake a compact, faceted mesh at build time.
import { MarchingCubes } from 'three/addons/objects/MarchingCubes.js'
import { MeshoptSimplifier } from 'three/addons/libs/meshopt_simplifier.module.js'
import { writeFile } from 'node:fs/promises'

function union(a, b, k) {
  return Math.min(a, b) - Math.max(k - Math.abs(a - b), 0) ** 2 / (4 * k)
}

function rabbit(x, y, z) {
  function oval(cx, cy, cz, a, b, c, tilt = 0, lean = 0) {
    const u = x - cx,
      v = y - cy,
      w = z - cz
    const t = Math.cos(tilt),
      s = Math.sin(tilt)
    return (
      (Math.sqrt(((u - w * lean) / a) ** 2 + ((v * t - w * s) / b) ** 2 + ((w * t + v * s) / c) ** 2) - 1) *
      Math.min(a, b, c)
    )
  }
  let d = oval(0, 6, 25, 21, 24, 29, -0.38)
  d = union(d, oval(0, -7, 34, 16, 16, 25, -0.33), 6)
  d = union(d, oval(0, -15, 56, 16, 17, 16, -0.1), 5)
  d = union(d, oval(0, -25, 52, 11, 11, 9), 6)
  d = union(d, oval(0, -35, 54, 3, 2, 2.5), 1)
  d = union(d, oval(0, 31, 19, 9, 9, 9), 2)
  for (const side of [-1, 1]) {
    const tilt = side === 1 ? 0.37 : 0.15
    d = union(d, oval(side * 10, -7, 81, 6.5, 5, 23, tilt, side * 0.18), 3)
    d = -union(-d, oval(side * 10, -11, 83, 4, 3, 17, tilt, side * 0.18), 1)
    d = union(d, oval(side * 15, 7, 16, 11, 16, 18, 0.16), 3)
    d = union(d, oval(side * 16, -3, 4, 8, 15, 6), 2)
    d = union(d, oval(side * 8, -15, 16, 7, 7, 19, 0.19), 3)
    d = union(d, oval(side * 8, -20, 4, 7, 10, 6), 2)
    d = -union(-d, oval(side * 11.5, -26.7, 59, 2.2, 2.4, 2.4), 0.9)
  }
  return Math.max(-z, d)
}

const n = 136
const mc = new MarchingCubes(n, undefined, false, false, 200000)
mc.isolation = 0
for (let i = 0; i < mc.field.length; i++) {
  const x = (i % n) - n / 2,
    y = (Math.floor(i / n) % n) - n / 2,
    z = Math.floor(i / (n * n)) - 10.5
  mc.field[i] = -rabbit(x, y, z)
}
mc.update()
await MeshoptSimplifier.ready
const all = mc.indexArray.slice(0, mc.geometry.drawRange.count)
const vertices = mc.positionArray.slice(0, (1 + all.reduce((a, b) => Math.max(a, b))) * 3)
const [indices] = MeshoptSimplifier.simplify(all, vertices, 3, 5700, 0.025)
const [remap, count] = MeshoptSimplifier.compactMesh(indices)
const positions = new Array(3 * count)
for (let i = 0; i < remap.length; i++) {
  if (remap[i] >= count) continue
  for (let j = 0; j < 3; j++) {
    positions[3 * remap[i] + j] =
      Math.round(((vertices[3 * i + j] * n) / 2 + (j === 2 ? n / 2 - 10.5 : 0)) * 100) / 100
  }
}
await writeFile('web/rabbit.json', JSON.stringify({ positions, indices: [...indices] }))
console.log(count, 'vertices,', indices.length / 3, 'triangles')
