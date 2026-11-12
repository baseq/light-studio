import * as THREE from 'three'
import { createFrustumDepthScratch, nearestDepthInFrustum, type ViewFrustum } from '../../core/math/frustumDepth'

const corners = new Float64Array(24)
const scratch = createFrustumDepthScratch()
const frustum: ViewFrustum = { tanX: 1, tanY: 1, near: 0.05, far: 500 }
const modelView = new THREE.Matrix4()
const v = new THREE.Vector3()
let camera: THREE.PerspectiveCamera | null = null
let nearest = Infinity

function visit(o: THREE.Object3D): void {
  if (!camera || nearest <= frustum.near) return
  const mesh = o as THREE.Mesh
  if (!mesh.isMesh || !o.layers.test(camera.layers)) return
  // Skinned and instanced meshes move their vertices away from the geometry's box: assume they may reach the near plane.
  if ((o as THREE.SkinnedMesh).isSkinnedMesh || (o as THREE.InstancedMesh).isInstancedMesh) {
    nearest = frustum.near
    return
  }
  const geometry = mesh.geometry
  if (!geometry.boundingBox) geometry.computeBoundingBox() // once per geometry
  const box = geometry.boundingBox
  if (!box || box.isEmpty()) return
  modelView.multiplyMatrices(camera.matrixWorldInverse, o.matrixWorld)
  for (let i = 0; i < 8; i++) {
    v.set(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z).applyMatrix4(modelView)
    corners[i * 3] = v.x
    corners[i * 3 + 1] = v.y
    corners[i * 3 + 2] = v.z
  }
  nearest = Math.min(nearest, nearestDepthInFrustum(corners, frustum, scratch))
}

/**
 * The nearest distance (metres along the camera's axis) at which anything the camera draws may be in its view: the smallest depth of each
 * visible mesh's bounding box clipped to the view (at least the near plane), or Infinity when nothing is. A bound, from the boxes alone: no
 * pixel is read. The scene must be in the camera view's look (editor objects hidden) and its world matrices current.
 */
export function nearestContentM(scene: THREE.Scene, cine: THREE.PerspectiveCamera, sensorWidth: number, sensorHeight: number, focalLength: number): number {
  camera = cine
  nearest = Infinity
  frustum.tanX = sensorWidth / (2 * focalLength)
  frustum.tanY = sensorHeight / (2 * focalLength)
  frustum.near = cine.near
  frustum.far = cine.far
  scene.traverseVisible(visit)
  camera = null
  return nearest
}
