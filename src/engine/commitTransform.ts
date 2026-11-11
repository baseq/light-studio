import type * as THREE from 'three'
import { MIN_SCALE } from '../core/math/snap'
import { setTransform } from '../core/scene/edit'
import type { Transform } from '../core/schema/types'
import { useDocumentStore } from '../store/documentStore'
import { useEditorStore } from '../store/editorStore'

/** The object's local transform as document data. Scale is clamped so it can never collapse. */
export function readTransform(object: THREE.Object3D): Transform {
  const { position: p, quaternion: q, scale: s } = object
  return {
    position: { x: p.x, y: p.y, z: p.z },
    rotation: { x: q.x, y: q.y, z: q.z, w: q.w },
    scale: { x: Math.max(MIN_SCALE, s.x), y: Math.max(MIN_SCALE, s.y), z: Math.max(MIN_SCALE, s.z) },
  }
}

/** One history entry that stores the object's transform for the node (in the active shot, if any). */
export function commitTransform(id: string, object: THREE.Object3D): void {
  const next = readTransform(object)
  const shotId = useEditorStore.getState().activeShotId
  useDocumentStore.getState().apply((draft) => {
    if (!Object.hasOwn(draft.nodes, id)) return
    setTransform(draft, shotId !== null && Object.hasOwn(draft.shots, shotId) ? shotId : null, id, next)
  })
}
