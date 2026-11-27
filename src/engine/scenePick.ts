import * as THREE from 'three'
import type { Vec3 } from '../core/schema/types'
import { getObject, SCENE_ROOT_ID } from './objectRegistry'

/** Whether an object and every ancestor is visible (three.js raycasts hidden objects too). */
export function effectivelyVisible(object: THREE.Object3D): boolean {
  for (let o: THREE.Object3D | null = object; o; o = o.parent) if (!o.visible) return false
  return true
}

/** The id of the innermost node an object belongs to (its own group, or the nearest ancestor's), or null. */
function nodeIdOf(object: THREE.Object3D): string | null {
  for (let o: THREE.Object3D | null = object; o; o = o.parent) {
    const id = (o.userData as { nodeId?: unknown }).nodeId
    if (typeof id === 'string') return id
  }
  return null
}

const FLOOR = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0)
const raycaster = new THREE.Raycaster()
const pointer = new THREE.Vector2()

/**
 * What a press at `ndc` (normalised device coordinates across the editor view) meets, as a tap would select it: the nearest visible node
 * under it, from a raycast against the registered scene (react-three-fiber's tap-to-select casts the same ray against the same node groups,
 * nearest first, skipping hidden objects; see SceneNodes); and where the ray meets the floor plane y = 0 (null when it never does).
 */
export function pickScene(camera: THREE.Camera, ndc: { x: number; y: number }): { nodeId: string | null; floorPoint: Vec3 | null } {
  camera.updateMatrixWorld()
  raycaster.setFromCamera(pointer.set(ndc.x, ndc.y), camera)
  let nodeId: string | null = null
  const root = getObject(SCENE_ROOT_ID)
  if (root) {
    root.updateWorldMatrix(true, true)
    for (const hit of raycaster.intersectObject(root, true)) {
      if (!effectivelyVisible(hit.object)) continue
      nodeId = nodeIdOf(hit.object)
      if (nodeId !== null) break
    }
  }
  const floor = raycaster.ray.intersectPlane(FLOOR, new THREE.Vector3())
  return { nodeId, floorPoint: floor ? { x: floor.x, y: 0, z: floor.z } : null }
}
