// Copies the Draco and Basis/KTX2 decoders from the installed `three` into public/, so their versions always match
// and the app serves them from its own origin (offline, and over plain HTTP on a LAN).
import { cpSync, mkdirSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const libs = path.join(root, 'node_modules/three/examples/jsm/libs')
const copies = [
  ['draco', ['draco_decoder.js', 'draco_decoder.wasm', 'draco_wasm_wrapper.js']],
  ['basis', ['basis_transcoder.js', 'basis_transcoder.wasm']],
]
for (const [dir, files] of copies) {
  const out = path.join(root, 'public', dir)
  mkdirSync(out, { recursive: true })
  for (const f of files) cpSync(path.join(libs, dir, f), path.join(out, f))
}
