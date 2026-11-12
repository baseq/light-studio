import * as THREE from 'three'

/**
 * The neutral material of Clay mode. The hex is read as sRGB (the colour of an 18-percent-ish mid grey as a designer picks it), so the
 * linear albedo the renderer lights is about 0.216, not 0.5. Roughness 0.5 keeps a gentle highlight so form still reads.
 */
export const CLAY = { color: '#808080', roughness: 0.5, metalness: 0 } as const

/** One clay material per original, so every instance of a model shares them and a toggle never builds new ones. */
const clays = new WeakMap<THREE.Material, THREE.Material>()

type Maps = Partial<Pick<THREE.MeshStandardMaterial, 'normalMap' | 'normalScale' | 'alphaMap' | 'alphaTest' | 'alphaHash' | 'map'>>

/**
 * The clay material for an original: neutral grey, keeping only what shapes the surface and not what colours it. Kept: `side`, the base-colour map's alpha for a cut-out (alphaTest or alphaHash; colour is not read),
 * `flatShading`, the normal map (and its scale), and, for a cut-out (alphaTest above 0 with an alpha map), the alpha map and threshold.
 * Dropped: colour, roughness, metalness, emissive, every other map, vertex colours and transparency (clay is drawn opaque).
 * Skinning and morph targets are per mesh in three, so the material needs nothing for them.
 */
export function clayMaterialFor(original: THREE.Material): THREE.Material {
  const cached = clays.get(original)
  if (cached) return cached
  const src = original as THREE.Material & Maps & { flatShading?: boolean }
  const m = new THREE.MeshStandardMaterial({ color: CLAY.color, roughness: CLAY.roughness, metalness: CLAY.metalness, side: original.side })
  if (src.normalMap) {
    m.normalMap = src.normalMap
    if (src.normalScale) m.normalScale.copy(src.normalScale)
  }
  if (src.alphaMap && src.alphaTest > 0) {
    m.alphaMap = src.alphaMap
    m.alphaTest = src.alphaTest
  }
  // A glTF MASK material (GLTFLoader never sets alphaMap) cuts out by its base-colour map's alpha. Clay keeps that map, shared and never
  // cloned, but only reads its alpha. The shadow pass also tests `map && alphaTest > 0` (three WebGLShadowMap.js), so shadows stay cut.
  if (src.map && (src.alphaTest > 0 || src.alphaHash)) {
    m.map = src.map
    if (src.alphaTest > 0) m.alphaTest = src.alphaTest
    if (src.alphaHash) m.alphaHash = true
    m.onBeforeCompile = (shader) => {
      // map_fragment is `diffuseColor *= texture2D( map, vMapUv )` (vMapUv comes from uv_pars_fragment); this keeps the alpha only.
      shader.fragmentShader = shader.fragmentShader.replace('#include <map_fragment>', '#ifdef USE_MAP\n diffuseColor.a *= texture2D( map, vMapUv ).a;\n#endif')
    }
    m.customProgramCacheKey = () => 'clay-alpha-map'
  }
  if (src.flatShading) m.flatShading = true
  m.name = `clay:${original.name}`
  clays.set(original, m)
  // The twin goes with its original (a prop's paint material is disposed by React when the prop goes).
  original.addEventListener('dispose', () => disposeClayFor(original))
  return m
}

/** Disposes the clay material of an original (not its textures: they are the original's) and forgets it. */
export function disposeClayFor(original: THREE.Material): void {
  const clay = clays.get(original)
  if (!clay) return
  clays.delete(original)
  clay.dispose()
}

type Applied = { original: THREE.Material | THREE.Material[]; clay: THREE.Material | THREE.Material[] }

/** Every mesh clay is on now, with the material(s) it had before and the clay it was given. */
const applied = new Map<THREE.Mesh, Applied>()

/** The clay twin of an original, its side brought up to date (a prop's material changes side when its shape becomes a plane). */
function clayOf(original: THREE.Material): THREE.Material {
  const clay = clayMaterialFor(original)
  if (clay.side !== original.side) {
    clay.side = original.side
    clay.needsUpdate = true
  }
  return clay
}

/**
 * Puts clay on, or the originals back, on every mesh under `root`. Works on the meshes' own `material` slot only: the originals (which
 * a model's clones share with the cached template) are never touched. Idempotent in both directions. A mesh whose material someone else
 * replaced while clay was on (React swapping a prop's material) keeps the new one when clay comes off.
 */
export function applyClay(root: THREE.Object3D, on: boolean): void {
  root.traverse((o) => {
    const mesh = o as THREE.Mesh
    if (!mesh.isMesh) return
    const entry = applied.get(mesh)
    if (entry && entry.clay !== mesh.material) {
      applied.delete(mesh) // replaced from outside: what is there now is the original
    } else if (entry) {
      if (on) return
      mesh.material = entry.original
      applied.delete(mesh)
      return
    }
    if (!on) return
    const original = mesh.material
    const clay = Array.isArray(original) ? original.map(clayOf) : clayOf(original)
    applied.set(mesh, { original, clay })
    mesh.material = clay
  })
}

const showOriginal = (entry: Applied, mesh: THREE.Mesh) => {
  if (mesh.material === entry.clay) mesh.material = entry.original
}
const showClay = (entry: Applied, mesh: THREE.Mesh) => {
  if (mesh.material === entry.original) mesh.material = entry.clay
}

/**
 * Clay is a view of the editor only: the camera view shows the real materials. Puts every clayed mesh's own material(s) back, for one render;
 * `resumeClay` puts the clay back. Builds nothing (the same material objects and arrays are swapped).
 */
export function suspendClay(): void {
  applied.forEach(showOriginal)
}

/** Undoes `suspendClay`. */
export function resumeClay(): void {
  applied.forEach(showClay)
}
