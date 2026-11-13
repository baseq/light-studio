import type * as THREE from 'three'
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { KTX2Loader } from 'three/examples/jsm/loaders/KTX2Loader.js'
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js'
import { gltfUsesExtension } from '../../core/assets/gltfJson'

/** Where the decoders are served from: the app's own origin (copied from `three` by `npm run copy-decoders`), so they work offline. */
export const DRACO_DECODER_PATH = '/draco/'
export const BASIS_TRANSCODER_PATH = '/basis/'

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
const ktx2Ready = new Promise<void>((resolve) => {
  ktx2Configured = resolve
})

/** Tells the KTX2 loader which compressed texture formats the GPU takes. Call once, when the renderer exists. */
export function configureKtx2(renderer: THREE.WebGLRenderer): void {
  ktx2Loader().detectSupport(renderer)
  ktx2Configured()
}

/**
 * Parses the bytes of a .glb (or a single-file .gltf) into a scene graph. Rejects when it is not a readable model. A model with KTX2
 * (KHR_texture_basisu) textures waits until the KTX2 loader knows the GPU (`configureKtx2`); others are parsed at once.
 */
export async function parseModel(data: ArrayBuffer): Promise<THREE.Object3D> {
  if (gltfUsesExtension(data, 'KHR_texture_basisu')) await ktx2Ready
  return new Promise((resolve, reject) => {
    gltfLoader().parse(data, '', (result) => resolve(result.scene), (e) => reject(e instanceof Error ? e : new Error(String(e.message ?? e))))
  })
}
