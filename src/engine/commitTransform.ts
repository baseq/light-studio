import type * as THREE from 'three'
import { MIN_SCALE } from '../core/math/snap'
import { resolveNode } from '../core/scene/resolve'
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

const EPSILON = 1e-9
const close = (a: number, b: number) => Math.abs(a - b) <= EPSILON
const sameTransform = (a: Transform, b: Transform) =>
  (['position', 'scale'] as const).every((k) => close(a[k].x, b[k].x) && close(a[k].y, b[k].y) && close(a[k].z, b[k].z)) &&
  close(a.rotation.x, b.rotation.x) && close(a.rotation.y, b.rotation.y) && close(a.rotation.z, b.rotation.z) && close(a.rotation.w, b.rotation.w)

/** One history entry that stores the object's transform for the node (in the active shot, if any). */
export function commitTransform(id: string, object: THREE.Object3D): void {
  const next = readTransform(object)
  const shotId = useEditorStore.getState().activeShotId
  useDocumentStore.getState().apply((draft) => {
    if (!Object.hasOwn(draft.nodes, id)) return
    const shot = shotId !== null && Object.hasOwn(draft.shots, shotId) ? shotId : null
    // A tap on a handle, or a drag that snaps back, changes nothing and must not add an undo step.
    if (sameTransform(resolveNode(draft, shot, id).transform, next)) return
    setTransform(draft, shot, id, next)
  })
}
