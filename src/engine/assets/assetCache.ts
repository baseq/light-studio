import * as THREE from 'three'
import { acceleratedRaycast, computeBoundsTree, disposeBoundsTree } from 'three-mesh-bvh'

export type ModelTemplate = { scene: THREE.Object3D; size: THREE.Vector3 }

export type AssetErrorCode = 'missing' | 'invalid' | 'too-large' | 'unsupported'

export class AssetError extends Error {
  code: AssetErrorCode
  constructor(code: AssetErrorCode, message: string) {
    super(message)
    this.code = code
    this.name = 'AssetError'
  }
}

export interface AssetCache {
  /** Loads once per id however many callers ask. Rejects AssetError('missing' | 'invalid'); a rejected acquire holds no reference. */
  acquireModel(id: string): Promise<ModelTemplate>
  /** One release per successful (or still pending) acquire. At zero references the template's GPU resources are disposed. */
  releaseModel(id: string): void
  stats(): { models: number; references: number }
}

export type AssetCacheDeps = {
  getBlob(id: string): Promise<Blob>
  parseModel(data: ArrayBuffer): Promise<THREE.Object3D>
}

let bvhInstalled = false
/** Makes every mesh with a bounds tree raycast through it. Meshes without one (props, the gizmo) are unaffected. */
function installBvh() {
  if (bvhInstalled) return
  bvhInstalled = true
  THREE.BufferGeometry.prototype.computeBoundsTree = computeBoundsTree
  THREE.BufferGeometry.prototype.disposeBoundsTree = disposeBoundsTree
  THREE.Mesh.prototype.raycast = acceleratedRaycast
}

/** Frees the GPU resources of everything under `root`: geometries (and their bounds trees), materials, their textures, skeletons. */
export function disposeObject3D(root: THREE.Object3D): void {
  const geometries = new Set<THREE.BufferGeometry>()
  const materials = new Set<THREE.Material>()
  const skeletons = new Set<THREE.Skeleton>()
  root.traverse((o) => {
    if ((o as THREE.InstancedMesh).isInstancedMesh) (o as THREE.InstancedMesh).dispose() // its own instance buffers
    const mesh = o as Partial<THREE.Mesh & THREE.SkinnedMesh>
    if (mesh.geometry) geometries.add(mesh.geometry)
    if (mesh.material) for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) materials.add(m)
    if (mesh.skeleton) skeletons.add(mesh.skeleton)
  })
  const textures = new Set<THREE.Texture>()
  for (const m of materials) for (const v of Object.values(m)) if (v && (v as THREE.Texture).isTexture) textures.add(v as THREE.Texture)
  geometries.forEach((g) => {
    g.disposeBoundsTree?.()
    g.dispose()
  })
  materials.forEach((m) => m.dispose())
  textures.forEach((t) => t.dispose())
  skeletons.forEach((s) => s.dispose())
}

/**
 * Frees only what an instance made for itself: its skeleton textures and the buffers of its InstancedMeshes (each clone
 * has its own instanceMatrix, and `dispose()` frees just those). Geometries and materials belong to the template.
 */
export function disposeInstanceResources(instance: THREE.Object3D): void {
  instance.traverse((o) => {
    if ((o as THREE.InstancedMesh).isInstancedMesh) (o as THREE.InstancedMesh).dispose()
    ;(o as Partial<THREE.SkinnedMesh>).skeleton?.dispose()
  })
}

type Entry = {
  refs: number
  load: Promise<ModelTemplate>
  template: ModelTemplate | null
}

/** One per app. Counts references per asset id and disposes a model's GPU resources when the last one is released. */
export function createAssetCache(deps: AssetCacheDeps): AssetCache {
  installBvh()
  const entries = new Map<string, Entry>()

  async function load(id: string): Promise<ModelTemplate> {
    let blob: Blob
    try {
      blob = await deps.getBlob(id)
    } catch (e) {
      throw new AssetError('missing', `The file for asset ${id} is not stored: ${e instanceof Error ? e.message : String(e)}`)
    }
    let scene: THREE.Object3D
    try {
      scene = await deps.parseModel(await blob.arrayBuffer())
    } catch (e) {
      throw new AssetError('invalid', `Asset ${id} is not a readable model: ${e instanceof Error ? e.message : String(e)}`)
    }
    scene.updateMatrixWorld(true)
    scene.traverse((o) => {
      const mesh = o as THREE.Mesh
      // A skinned mesh is posed by its bones, so a tree built on the rest pose would miss.
      if (mesh.isMesh && !(o as THREE.SkinnedMesh).isSkinnedMesh && mesh.geometry.getAttribute('position')) mesh.geometry.computeBoundsTree()
    })
    const size = new THREE.Box3().setFromObject(scene).getSize(new THREE.Vector3())
    return { scene, size }
  }

  return {
    acquireModel(id) {
      let entry = entries.get(id)
      if (!entry) {
        // The handlers run after `created` exists, because a promise callback never runs synchronously.
        const promise = load(id).then(
          (template) => {
            created.template = template
            // Everyone let go while it was loading: nothing will ever use it.
            if (created.refs === 0 && entries.get(id) === created) {
              entries.delete(id)
              disposeObject3D(template.scene)
            }
            return template
          },
          (e: unknown) => {
            if (entries.get(id) === created) entries.delete(id)
            throw e
          },
        )
        const created: Entry = { refs: 0, template: null, load: promise }
        entries.set(id, created)
        entry = created
      }
      entry.refs++
      return entry.load
    },
    releaseModel(id) {
      const entry = entries.get(id)
      if (!entry || entry.refs === 0) return
      entry.refs--
      // While still loading the entry stays, so a remount (React StrictMode) shares the load; the load settles it.
      if (entry.refs === 0 && entry.template) {
        entries.delete(id)
        disposeObject3D(entry.template.scene)
      }
    },
    stats() {
      let references = 0
      entries.forEach((e) => (references += e.refs))
      return { models: entries.size, references }
    },
  }
}
