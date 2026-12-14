import * as THREE from 'three'
import { MIN_SCALE } from '../core/math/snap'
import { clampWallMove, holdWorldInBounds } from '../core/scene/bounds'
import { parentToWorld } from '../core/scene/world'
import { resolveNode } from '../core/scene/resolve'
import { transformOf, wallTransform } from '../core/scene/walls'
import { setTransform } from '../core/scene/edit'
import { hasSize, keepBottom, propLocalBox, type LocalBox } from '../core/scene/size'
import type { SceneNode, Transform } from '../core/schema/types'
import { modelStatusOf } from './assets/modelStatus'
import { useDocumentStore } from '../store/documentStore'
import { activeShot } from '../store/resolvedNode'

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
  const shot = activeShot()
  useDocumentStore.getState().apply((draft) => {
    if (!Object.hasOwn(draft.nodes, id)) return
    // A tap on a handle, or a drag that snaps back, changes nothing and must not add an undo step.
    if (sameTransform(transformOf(resolveNode(draft, shot, id)), next)) return
    setTransform(draft, shot, id, next)
  })
}

/** Puts the object back at the node's stored transform (in the active shot, if any): a gizmo drag dropped by a press-and-hold leaves no trace. */
export function restoreTransform(id: string, object: THREE.Object3D): void {
  const doc = useDocumentStore.getState().doc
  if (!Object.hasOwn(doc.nodes, id)) return
  const { position: p, rotation: q, scale: s } = transformOf(resolveNode(doc, activeShot(), id))
  object.position.set(p.x, p.y, p.z)
  object.quaternion.set(q.x, q.y, q.z, q.w)
  object.scale.set(s.x, s.y, s.z)
}

const world = new THREE.Vector3()

/**
 * Holds an object being dragged (by the gizmo, in the plan, by the side view's height handle) inside the scene's bounds, as `setTransform`
 * will store it when the drag is committed: its origin at the nearest point inside them in the world (moved in its parent's space), except
 * along the axes the drag has left where the document has them; a wall moved only as far as keeps both its ends inside. A sun or moon is
 * left where it is.
 */
export function holdInBounds(id: string, object: THREE.Object3D): void {
  const doc = useDocumentStore.getState().doc
  const node = Object.hasOwn(doc.nodes, id) ? doc.nodes[id] : undefined
  if (!node || (node.kind === 'light' && node.lightType === 'sun')) return
  if (node.kind === 'wall') {
    const c = wallTransform(node).position
    const m = clampWallMove(node, object.position.x - c.x, object.position.z - c.z, doc.bounds)
    object.position.x = c.x + m.dx
    object.position.z = c.z + m.dz
    object.updateMatrixWorld()
    return
  }
  object.updateWorldMatrix(true, false)
  world.setFromMatrixPosition(object.matrixWorld)
  const seen = resolveNode(doc, activeShot(), id)
  const before = seen.kind === 'wall' ? null : parentToWorld(doc, activeShot(), seen.parentId, seen.transform.position)
  const inside = holdWorldInBounds({ x: world.x, y: world.y, z: world.z }, doc.bounds, { before })
  if (inside.x === world.x && inside.y === world.y && inside.z === world.z) return
  world.set(inside.x, inside.y, inside.z)
  if (object.parent) object.parent.worldToLocal(world)
  object.position.copy(world)
  object.updateMatrixWorld()
}

/** The box a node is sized by: a prop's primitive, or a model's as its file loaded (null while loading, and for anything else). */
function sizedBox(node: SceneNode, id: string): LocalBox | null {
  if (node.kind === 'prop') return propLocalBox(node.shape)
  if (node.kind !== 'model') return null
  const status = modelStatusOf(id)
  return status?.state === 'ready' && hasSize(status.box) ? status.box : null
}

/**
 * Keeps a prop's or loaded model's lowest point where it was at the drag's start (`start`) while the Scale handles resize it (size-in-metres
 * design, rule 3): the object is moved straight up or down, so it grows upward from the floor or the table it stands on.
 */
export function holdBottom(id: string, object: THREE.Object3D, start: Transform): void {
  const doc = useDocumentStore.getState().doc
  if (!Object.hasOwn(doc.nodes, id)) return
  const shot = activeShot()
  const seen = resolveNode(doc, shot, id)
  if (seen.kind === 'wall') return
  const box = sizedBox(seen, id)
  if (!box) return
  const p = keepBottom(doc, shot, seen.parentId, start, readTransform(object), box).position
  object.position.set(p.x, p.y, p.z)
  object.updateMatrixWorld()
}

/**
 * A Scale-handle drag as its release will store it: the lowest point kept (holdBottom), then the origin held inside the bounds as
 * `setTransform` holds it, so a box grown up past the ceiling is previewed where it lands, not above it and then jumping (old minor D4).
 */
export function holdScaled(id: string, object: THREE.Object3D, start: Transform): void {
  holdBottom(id, object, start)
  holdInBounds(id, object)
}
