import type * as THREE from 'three'
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { KTX2Loader } from 'three/examples/jsm/loaders/KTX2Loader.js'
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js'
import { gltfUsesExtension } from '../../core/assets/gltfJson'

/**
 * Where the decoders are served from: the app's own origin (copied from `three` by `npm run copy-decoders`), so they work offline, under the
 * app's base path (`/` locally, the repository's sub-path on GitHub Pages).
 */
export const DRACO_DECODER_PATH = `${import.meta.env.BASE_URL}draco/`
export const BASIS_TRANSCODER_PATH = `${import.meta.env.BASE_URL}basis/`

let ktx2: KTX2Loader | null = null
let gltf: GLTFLoader | null = null

function ktx2Loader(): KTX2Loader {
  return (ktx2 ??= new KTX2Loader().setTranscoderPath(BASIS_TRANSCODER_PATH))
}

function gltfLoader(): GLTFLoader {
  if (!gltf) {
    const draco = new DRACOLoader().setDecoderPath(DRACO_DECODER_PATH)
    gltf = new GLTFLoader().setDRACOLoader(draco).setMeshoptDecoder(MeshoptDecoder).setKTX2Loader(ktx2Loader())
  }
  return gltf
}

/**
 * Resolved once the KTX2 loader knows the GPU (`configureKtx2`). Until then KTX2Loader.parse throws "Missing initialization with
 * .detectSupport( renderer )", which GLTFLoader catches, logs as "Couldn't load texture" and turns into a missing texture: a model whose
 * first parse starts before the canvas exists (an import right after the page loads, or a stored scene opened at start-up) would come in
 * untextured.
 */
let ktx2Configured: () => void = () => {}
let ktx2IsConfigured = false
const ktx2Ready = new Promise<void>((resolve) => {
  ktx2Configured = resolve
})

/**
 * How long a KTX2 model's parse waits for the canvas before it gives up (ms). The canvas is made within the first second or so of start-up;
 * a stored scene opened at start-up, or an import right after the page loads, waits for it. Without WebGL the canvas is never made, and
 * the parse would otherwise never settle (an import would show nothing at all): it rejects instead, and the import shows its error.
 */
export const KTX2_WAIT_MS = 10_000

/** Tells the KTX2 loader which compressed texture formats the GPU takes. Call once, when the renderer exists. */
export function configureKtx2(renderer: THREE.WebGLRenderer): void {
  ktx2Loader().detectSupport(renderer)
  ktx2IsConfigured = true
  ktx2Configured()
}

/** Resolves once the KTX2 loader is configured; rejects at once without WebGL 2, or after KTX2_WAIT_MS without a canvas. */
function waitForKtx2(): Promise<void> {
  if (ktx2IsConfigured) return Promise.resolve()
  if (typeof WebGL2RenderingContext === 'undefined') return Promise.reject(new Error('This browser has no WebGL 2: KTX2 textures cannot be transcoded'))
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`No canvas after ${KTX2_WAIT_MS / 1000} s: KTX2 textures cannot be transcoded without one`)), KTX2_WAIT_MS)
    void ktx2Ready.then(() => {
      clearTimeout(timer)
      resolve()
    })
  })
}

/**
 * Parses the bytes of a .glb (or a single-file .gltf) into a scene graph. Rejects when it is not a readable model. A model with KTX2
 * (KHR_texture_basisu) textures waits until the KTX2 loader knows the GPU (`configureKtx2`), at most KTX2_WAIT_MS; others are parsed at once.
 */
export async function parseModel(data: ArrayBuffer): Promise<THREE.Object3D> {
  if (gltfUsesExtension(data, 'KHR_texture_basisu')) await waitForKtx2()
  return new Promise((resolve, reject) => {
    gltfLoader().parse(data, '', (result) => resolve(result.scene), (e) => reject(e instanceof Error ? e : new Error(String(e.message ?? e))))
  })
}
