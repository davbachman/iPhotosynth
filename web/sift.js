// CPU equivalent of colmap-wasm's default SIFT matcher for non-WebGPU contexts.
// Compute a row of integer similarities at a time and update the two nearest
// neighbors in *both* directions. Extra storage stays linear in feature count.
const bytes = 128
const f32 = Math.fround
const angle = (dot) => f32(Math.acos(Math.min(1, dot / (512 * 512))))

function passes(best, second) {
  const distance = angle(best)
  return distance <= f32(0.7) && distance < f32(f32(0.8) * angle(second))
}

export function matchPair(A, B) {
  const n = A.length / bytes,
    m = B.length / bytes
  if (!Number.isInteger(n) || !Number.isInteger(m)) throw new Error('Expected 128 bytes per SIFT descriptor.')
  if (!n || !m) return { ia: new Uint32Array(), ib: new Uint32Array() }

  const best = new Uint32Array(m)
  const second = new Uint32Array(m)
  const reverse = new Uint32Array(m)
  const forward = new Int32Array(n)
  const nextRow = rows(A, B)
  for (let i = 0; i < n; i++) {
    const row = nextRow(i)
    let winner = -1,
      first = 0,
      runnerUp = 0
    for (let j = 0; j < m; j++) {
      const dot = row[j]
      if (dot > first) {
        runnerUp = first
        first = dot
        winner = j
      } else if (dot > runnerUp) runnerUp = dot

      if (dot > best[j]) {
        second[j] = best[j]
        best[j] = dot
        reverse[j] = i
      } else if (dot > second[j]) second[j] = dot
    }
    forward[i] = passes(first, runnerUp) ? winner : -1
  }
  const ia = [],
    ib = []
  for (let i = 0; i < n; i++) {
    const j = forward[i]
    if (j >= 0 && reverse[j] === i && passes(best[j], second[j])) {
      ia.push(i)
      ib.push(j)
    }
  }
  return { ia: Uint32Array.from(ia), ib: Uint32Array.from(ib) }
}

let kernel
function rows(A, B) {
  const count = B.length / bytes
  if (kernel === undefined) {
    try {
      const data = Uint8Array.from(atob(simd), (c) => c.charCodeAt(0))
      kernel = new WebAssembly.Instance(new WebAssembly.Module(data)).exports
    } catch {
      kernel = null // Older engines may lack SIMD.
    }
  }
  if (kernel) {
    const { memory, row } = kernel
    const offset = A.length + B.length
    const needed = offset + count * 4 - memory.buffer.byteLength
    if (needed > 0) memory.grow(Math.ceil(needed / 65536))
    const descriptors = new Uint8Array(memory.buffer)
    descriptors.set(A)
    descriptors.set(B, A.length)
    const out = new Uint32Array(memory.buffer, offset, count)
    return (i) => {
      row(i * bytes, A.length, offset, count)
      return out
    }
  }
  const out = new Uint32Array(count)
  return (i) => {
    for (let j = 0; j < count; j++) {
      let dot = 0
      for (let k = 0; k < bytes; k++) dot += A[i * bytes + k] * B[j * bytes + k]
      out[j] = dot
    }
    return out
  }
}

// The 180-byte SIMD routine below is compiled from this WebAssembly text.
// Rebuild with:
// sed -n '/^(module/,/^$/p' web/sift.js > /tmp/row.wat
// npx -p wabt@1.0.39 wat2wasm /tmp/row.wat -o /tmp/row.wasm && base64 < /tmp/row.wasm
/*
(module
  (memory (export "memory") 1)
  (func (export "row") (param $a i32) (param $b i32) (param $o i32) (param $n i32)
    (local $d v128) (local $i i32)
    (loop $row
      (local.set $i (i32.const 0))
      (local.set $d (v128.const i32x4 0 0 0 0))
      (loop $dot
        (local.set $d (i32x4.add (local.get $d)
          (i32x4.dot_i16x8_s
            (v128.load8x8_u (i32.add (local.get $a) (local.get $i)))
            (v128.load8x8_u (i32.add (local.get $b) (local.get $i))))))
        (br_if $dot (i32.lt_u (local.tee $i (i32.add (local.get $i) (i32.const 8))) (i32.const 128))))
      (i32.store (local.get $o)
        (i32.add
          (i32.add (i32x4.extract_lane 0 (local.get $d)) (i32x4.extract_lane 1 (local.get $d)))
          (i32.add (i32x4.extract_lane 2 (local.get $d)) (i32x4.extract_lane 3 (local.get $d)))))
      (local.set $b (i32.add (local.get $b) (i32.const 128)))
      (local.set $o (i32.add (local.get $o) (i32.const 4)))
      (br_if $row (local.tee $n (i32.sub (local.get $n) (i32.const 1)))))))

*/
const simd =
  'AGFzbQEAAAABCAFgBH9/f38AAwIBAAUDAQABBxACBm1lbW9yeQIAA3JvdwAACoQBAYEBAgF7AX8DQEEAIQX9DAAAAAAAAAAAAAAAAAAAAAAhBANAIAQgACAFav0CAwAgASAFav0CAwD9ugH9rgEhBCAFQQhqIgVBgAFJDQALIAIgBP0bACAE/RsBaiAE/RsCIAT9GwNqajYCACABQYABaiEBIAJBBGohAiADQQFrIgMNAAsL'
