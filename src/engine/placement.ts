import * as THREE from 'three'
import { NOT_A_SURFACE } from './editorOnly'
import { EDITOR_ONLY } from './metering'

/**
 * True when the object or one of its ancestors up to `root` is an editor helper (a camera body, a light's outline) or no surface to rest
 * on (a soft box's body: `NOT_A_SURFACE`).
 */
function notASurfaceInTree(object: THREE.Object3D, root: THREE.Object3D): boolean {
  for (let o: THREE.Object3D | null = object; o; o = o.parent) {
    if (o.userData[EDITOR_ONLY] === true || o.userData[NOT_A_SURFACE] === true) return true
    if (o === root) break
  }
  return false
}

function visibleInTree(object: THREE.Object3D, root: THREE.Object3D): boolean {
  for (let o: THREE.Object3D | null = object; o; o = o.parent) {
    if (!o.visible) return false
    if (o === root) break
  }
  return true
}

/**
 * World-space Y translation that rests the object's bounding box on the highest surface directly
 * below its bounding-box centre (other visible meshes, not editor helpers or soft box bodies, under `sceneRoot`, never the object itself
 * or its descendants), or on the floor y=0 when there is none.
 */
export function dropHeight(object: THREE.Object3D, sceneRoot: THREE.Object3D): number {
  sceneRoot.updateWorldMatrix(true, true)
  object.updateWorldMatrix(true, true)
  const box = new THREE.Box3().setFromObject(object)
  if (box.isEmpty()) return 0
  const centre = box.getCenter(new THREE.Vector3())

  const own = new Set<THREE.Object3D>()
  object.traverse((o) => own.add(o))
  const surfaces: THREE.Object3D[] = []
  sceneRoot.traverse((o) => {
    if ((o as THREE.Mesh).isMesh && !own.has(o) && visibleInTree(o, sceneRoot) && !notASurfaceInTree(o, sceneRoot)) surfaces.push(o)
  })

  const raycaster = new THREE.Raycaster(centre, new THREE.Vector3(0, -1, 0))
  raycaster.near = 0
  raycaster.far = Infinity
  const hits = raycaster.intersectObjects(surfaces, false)
  const floor = hits.length > 0 ? Math.max(0, ...hits.map((h) => h.point.y)) : 0
  return floor - box.min.y
}
