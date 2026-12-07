import { readFileSync, readdirSync } from 'node:fs'
import { Decoder } from 'jpeg-lossless-decoder-js'
import init, { decode, info } from '../pkg/jpeg_lossless_wasm.js'

await init({ module_or_path: readFileSync(new URL('../pkg/jpeg_lossless_wasm_bg.wasm', import.meta.url)) })

function jpegStream(file) {
  const b = readFileSync(file)
  let s = -1
  for (let i = 0; i < b.length - 2; i++) if (b[i] === 0xff && b[i + 1] === 0xd8 && b[i + 2] === 0xff) { s = i; break }
  let e = b.length - 2
  while (!(b[e] === 0xff && b[e + 1] === 0xd9)) e--
  return new Uint8Array(b.buffer, b.byteOffset + s, e + 2 - s)
}
const eq = (a, b) => a.length === b.length && a.every((v, i) => v === b[i])
function time(fn, minMs = 400) {
  for (let i = 0; i < 3; i++) fn()
  let n = 0, t0 = performance.now(), t
  do { fn(); n++ } while ((t = performance.now() - t0) < minMs)
  return t / n
}

const dir = new URL('../testdata/', import.meta.url).pathname
const files = process.argv[2] ? [process.argv[2]] : readdirSync(dir).filter((f) => f.endsWith('.dcm')).map((f) => dir + f)
console.log('file'.padEnd(34), 'size'.padEnd(16), 'match', 'js ms'.padStart(8), 'wasm ms'.padStart(8), 'speedup')
for (const f of files) {
  const jpg = jpegStream(f)
  const ab = jpg.slice().buffer
  const dec = new Decoder()
  const js = new Uint8Array(dec.decompress(ab))
  let wa, err
  try { wa = decode(jpg) } catch (e) { err = e.message }
  const [w, h, bpp] = err ? [] : info(jpg)
  const name = f.split('/').pop()
  if (err) { console.log(name.padEnd(34), 'WASM ERROR:', err); continue }
  const ok = eq(js, wa)
  const tj = time(() => new Decoder().decompress(ab))
  const tw = time(() => decode(jpg))
  console.log(name.padEnd(34), `${w}x${h}x${bpp}B`.padEnd(16), ok ? 'yes  ' : `NO(${js.length}/${wa.length})`, tj.toFixed(2).padStart(8), tw.toFixed(2).padStart(8), (tj / tw).toFixed(2) + 'x')
}
