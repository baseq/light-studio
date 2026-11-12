import * as THREE from 'three'

/**
 * The neutral material of Clay mode. The hex is read as sRGB (the colour of an 18-percent-ish mid grey as a designer picks it), so the
 * linear albedo the renderer lights is about 0.216, not 0.5. Roughness 0.5 keeps a gentle highlight so form still reads.
 */
export const CLAY = { color: '#808080', roughness: 0.5, metalness: 0 } as const

/** One clay material per original, so every instance of a model shares them and a toggle never builds new ones. */
const clays = new WeakMap<THREE.Material, THREE.Material>()

type Maps = Partial<Pick<THREE.MeshStandardMaterial, 'normalMap' | 'normalScale' | 'alphaMap' | 'alphaTest'>>

/**
 * The clay material for an original: neutral grey, keeping only what shapes the surface and not what colours it. Kept: `side`,
 * `flatShading`, the normal map (and its scale), and, for a cut-out (alphaTest above 0 with an alpha map), the alpha map and threshold.
 * Dropped: colour, roughness, metalness, emissive, every other map, vertex colours and transparency (clay is drawn opaque). A cut-out
 * whose holes come from the base-colour texture's alpha has no alpha map to keep and so renders as a solid in clay.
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
  if (src.flatShading) m.flatShading = true
  m.name = `clay:${original.name}`
  clays.set(original, m)
  return m
}

/** Disposes the clay material of an original (not its textures: they are the original's) and forgets it. */
export function disposeClayFor(original: THREE.Material): void {
  const clay = clays.get(original)
  if (!clay) return
  clays.delete(original)
  clay.dispose()
}

/** The materials a mesh had before clay replaced them. */
const originals = new WeakMap<THREE.Mesh, THREE.Material | THREE.Material[]>()

/**
 * Puts clay on, or the originals back, on every mesh under `root`. Works on the meshes' own `material` slot only: the originals (which
 * a model's clones share with the cached template) are never touched. Idempotent in both directions.
 */
export function applyClay(root: THREE.Object3D, on: boolean): void {
  root.traverse((o) => {
    const mesh = o as THREE.Mesh
    if (!mesh.isMesh) return
    const original = originals.get(mesh)
    if (on) {
      if (original) return
      originals.set(mesh, mesh.material)
      mesh.material = Array.isArray(mesh.material) ? mesh.material.map(clayMaterialFor) : clayMaterialFor(mesh.material)
    } else if (original) {
      mesh.material = original
      originals.delete(mesh)
    }
  })
}
