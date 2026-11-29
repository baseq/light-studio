import * as THREE from 'three'
import { aimRotation, yawOfRotation } from '../core/scene/aim'
import { isAimable } from '../core/scene/edit'
import { resolveNode } from '../core/scene/resolve'
import type { SceneNode, Vec3 } from '../core/schema/types'
import { useDocumentStore } from '../store/documentStore'
import { activeShot } from '../store/resolvedNode'
import { getObject } from './objectRegistry'

/**
 * Aiming while something is dragged (M3 Task 4, spec 7.6): a moved light or camera turns to keep facing its target before the move is
 * committed, and a target being dragged turns its object as it goes. The document is changed only when the drag ends (one undo step).
 */

type Preview = { id: string; target: Vec3 }

/** A target being dragged (the plan's target dot, the side view's target), in its node's parent's space, before it is committed. */
let preview: Preview | null = null

export const targetPreview = (): Preview | null => preview

export function setTargetPreview(next: Preview | null): void {
  preview = next
}

/** The node whose target is being dragged now, or null. */
export const planTargetDragging = (): string | null => preview?.id ?? null

/**
 * A node's target as shown now, in its parent's space: the one being dragged, else the active shot's (`seen`, when the caller has resolved
 * the node already); null for a free node, a sun or moon, or anything else.
 */
export function liveTargetOf(id: string, seen?: SceneNode): Vec3 | null {
  if (preview?.id === id) return preview.target
  const doc = useDocumentStore.getState().doc
  if (!Object.hasOwn(doc.nodes, id)) return null
  const node = seen ?? resolveNode(doc, activeShot(), id)
  return isAimable(node) && (node.kind === 'light' || node.kind === 'camera') ? node.target : null
}

const w = new THREE.Vector3()

/** A point in an object's parent's space as a world point. */
export function parentToWorld(object: THREE.Object3D, p: Vec3): Vec3 {
  w.set(p.x, p.y, p.z)
  if (object.parent) {
    object.parent.updateWorldMatrix(true, false)
    object.parent.localToWorld(w)
  }
  return { x: w.x, y: w.y, z: w.z }
}

/** A world point in an object's parent's space. */
export function worldToParent(object: THREE.Object3D, p: Vec3): Vec3 {
  w.set(p.x, p.y, p.z)
  if (object.parent) {
    object.parent.updateWorldMatrix(true, false)
    object.parent.worldToLocal(w)
  }
  return { x: w.x, y: w.y, z: w.z }
}

/** A node's target in the world as shown now (see `liveTargetOf`), or null. */
export function worldTargetOf(id: string): Vec3 | null {
  const object = getObject(id)
  const t = liveTargetOf(id)
  return object && t ? parentToWorld(object, t) : null
}

/**
 * Turns an aimed node's object to its target from where the object is now (a drag in progress moves it before it is committed), as the
 * document will once the move is committed (`setTransform` keeps an aimed node aimed). A free node is left as it is.
 */
export function aimLive(id: string, object: THREE.Object3D): void {
  const t = liveTargetOf(id)
  if (!t) return
  const q = object.quaternion
  const r = aimRotation({ x: object.position.x, y: object.position.y, z: object.position.z }, t, yawOfRotation({ x: q.x, y: q.y, z: q.z, w: q.w }))
  q.set(r.x, r.y, r.z, r.w)
  object.updateMatrixWorld()
}
