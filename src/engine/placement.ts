import * as THREE from 'three'

function visibleInTree(object: THREE.Object3D, root: THREE.Object3D): boolean {
  for (let o: THREE.Object3D | null = object; o; o = o.parent) {
    if (!o.visible) return false
    if (o === root) break
  }
  return true
}

/**
 * World-space Y translation that rests the object's bounding box on the highest surface directly
 * below its bounding-box centre (other visible meshes under `sceneRoot`, never the object itself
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
    if ((o as THREE.Mesh).isMesh && !own.has(o) && visibleInTree(o, sceneRoot)) surfaces.push(o)
  })

  const raycaster = new THREE.Raycaster(centre, new THREE.Vector3(0, -1, 0))
  raycaster.near = 0
  raycaster.far = Infinity
  const hits = raycaster.intersectObjects(surfaces, false)
  const floor = hits.length > 0 ? Math.max(0, ...hits.map((h) => h.point.y)) : 0
  return floor - box.min.y
}
