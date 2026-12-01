import * as THREE from 'three'
import type { LocalBox } from '../../core/scene/size'
import { acceleratedRaycast, computeBoundsTree, disposeBoundsTree } from 'three-mesh-bvh'
import type { EnvironmentSource } from '../../core/schema/types'
import { disposeClayFor } from '../clay'
import { decodeHdri, hdriTexture, HdriError } from './hdri'

/** A loaded model: its scene, its size, and its box in its root's space (where it starts as well as how big: the drawer's Size fields). */
export type ModelTemplate = { scene: THREE.Object3D; size: THREE.Vector3; box: LocalBox }

/**
 * A decoded environment: the equirectangular texture, normalised so that its own horizontal illuminance is 1 (scale it by the lux the scene
 * should get), the horizontal illuminance of the image (informational: nothing scales by it), and whether its brightest texels were limited
 * to the half-float maximum (the total light is still exact; the sun is a little less intense than in the file).
 */
export type EnvironmentImage = { texture: THREE.Texture; upIrradiance: number; clipped: boolean }

/** 'unavailable': there is no asset storage to look in right now (not a missing file: storage may come back). */
export type AssetErrorCode = 'missing' | 'invalid' | 'too-large' | 'unsupported' | 'unavailable'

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
  /**
   * Decodes an environment (a bundled one by name or a stored HDRI asset) once however many callers ask. Rejects AssetError('missing' | 'invalid')
   * (also for source 'none', which has no image); a rejected acquire holds no reference.
   */
  acquireEnvironment(source: EnvironmentSource): Promise<EnvironmentImage>
  /** One release per acquire. At zero references the texture is disposed, and with it the filtered copy three.js made for lighting. */
  releaseEnvironment(source: EnvironmentSource): void
  /**
   * Sets where stored files are read from (the current asset store), or null for none. Entries already loaded are untouched: they stay loaded
   * and on screen when the source goes away. Lookups made while there is none reject AssetError('unavailable').
   */
  setBlobSource(source: ((id: string) => Promise<Blob>) | null): void
  /** True while there is a blob source. */
  hasBlobSource(): boolean
  /** Calls `listener` whenever the blob source changes (the hooks retry lookups that were unavailable). Returns the unsubscribe function. */
  subscribeSource(listener: () => void): () => void
  stats(): { models: number; references: number }
  environmentStats(): { environments: number; references: number }
}

export type AssetCacheDeps = {
  /** Reads a stored file. Null while there is no asset storage (it failed, or is not open yet): stored files are then 'unavailable', not 'missing'. */
  getBlob: ((id: string) => Promise<Blob>) | null
  parseModel(data: ArrayBuffer): Promise<THREE.Object3D>
  /** The bytes of a bundled HDRI (served from the app's own origin). Without it, bundled environments are missing. */
  getBuiltin?(name: string): Promise<ArrayBuffer>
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
  materials.forEach((m) => {
    disposeClayFor(m) // the clay twin the Clay view made for it
    m.dispose()
  })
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

type EnvEntry = { refs: number; load: Promise<EnvironmentImage>; image: EnvironmentImage | null }

const environmentKey = (source: EnvironmentSource): string | null =>
  source.kind === 'builtin' ? `builtin:${source.name}` : source.kind === 'asset' ? `asset:${source.assetId}` : null

/** One per app. Counts references per asset id and disposes a model's GPU resources when the last one is released. */
export function createAssetCache(deps: AssetCacheDeps): AssetCache {
  installBvh()
  const entries = new Map<string, Entry>()
  const environments = new Map<string, EnvEntry>()
  // Read through this reference, which `setBlobSource` changes, so the one cache serves the whole life of the app.
  let getBlob = deps.getBlob
  const sourceListeners = new Set<() => void>()

  async function loadEnvironment(source: EnvironmentSource): Promise<EnvironmentImage> {
    let bytes: ArrayBuffer
    try {
      if (source.kind === 'builtin') {
        if (!deps.getBuiltin) throw new Error('no bundled environments')
        bytes = await deps.getBuiltin(source.name)
      } else if (source.kind === 'asset') {
        if (!getBlob) throw new AssetError('unavailable', 'There is no asset storage')
        bytes = await (await getBlob(source.assetId)).arrayBuffer()
      } else {
        throw new AssetError('invalid', 'The environment "none" has no image')
      }
    } catch (e) {
      if (e instanceof AssetError) throw e
      throw new AssetError('missing', `The environment image is not available: ${e instanceof Error ? e.message : String(e)}`)
    }
    try {
      // The texture is normalised by the image's up-irradiance, computed here, once: that is the only place the value is made.
      const { texture, upIrradiance, clipped } = hdriTexture(decodeHdri(bytes))
      return { texture, upIrradiance, clipped }
    } catch (e) {
      if (e instanceof HdriError && e.code === 'too-large') throw new AssetError('too-large', e.message)
      throw new AssetError('invalid', `The environment image is not readable: ${e instanceof Error ? e.message : String(e)}`)
    }
  }

  async function load(id: string): Promise<ModelTemplate> {
    if (!getBlob) throw new AssetError('unavailable', 'There is no asset storage')
    let blob: Blob
    try {
      blob = await getBlob(id)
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
    const b = new THREE.Box3().setFromObject(scene)
    return { scene, size: b.getSize(new THREE.Vector3()), box: { min: { x: b.min.x, y: b.min.y, z: b.min.z }, max: { x: b.max.x, y: b.max.y, z: b.max.z } } }
  }

  return {
    setBlobSource(source) {
      if (source === getBlob) return
      getBlob = source
      for (const l of [...sourceListeners]) l()
    },
    hasBlobSource: () => getBlob !== null,
    subscribeSource(listener) {
      sourceListeners.add(listener)
      return () => void sourceListeners.delete(listener)
    },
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
    acquireEnvironment(source) {
      const key = environmentKey(source)
      if (key === null) return Promise.reject(new AssetError('invalid', 'The environment "none" has no image'))
      let entry = environments.get(key)
      if (!entry) {
        const promise = loadEnvironment(source).then(
          (image) => {
            created.image = image
            if (created.refs === 0 && environments.get(key) === created) {
              environments.delete(key)
              image.texture.dispose()
            }
            return image
          },
          (e: unknown) => {
            if (environments.get(key) === created) environments.delete(key)
            throw e
          },
        )
        const created: EnvEntry = { refs: 0, image: null, load: promise }
        environments.set(key, created)
        entry = created
      }
      entry.refs++
      return entry.load
    },
    releaseEnvironment(source) {
      const key = environmentKey(source)
      const entry = key === null ? undefined : environments.get(key)
      if (key === null || !entry || entry.refs === 0) return
      entry.refs--
      if (entry.refs === 0 && entry.image) {
        environments.delete(key)
        entry.image.texture.dispose()
      }
    },
    stats() {
      let references = 0
      entries.forEach((e) => (references += e.refs))
      return { models: entries.size, references }
    },
    environmentStats() {
      let references = 0
      environments.forEach((e) => (references += e.refs))
      return { environments: environments.size, references }
    },
  }
}
