import * as THREE from 'three'
import { createFrustumDepthScratch, nearestDepthInFrustum, type ViewFrustum } from '../../core/math/frustumDepth'

const corners = new Float64Array(24)
const scratch = createFrustumDepthScratch()
const frustum: ViewFrustum = { tanX: 1, tanY: 1, near: 0.05, far: 500 }
const modelView = new THREE.Matrix4()
const v = new THREE.Vector3()
const size = new THREE.Vector3()
const posedSphere = new THREE.Sphere()
let camera: THREE.PerspectiveCamera | null = null
let nearest = Infinity

/** Whether a view-space sphere is wholly outside the view (beyond one of its planes), so nothing in it can be seen. */
function outside(x: number, y: number, z: number, r: number): boolean {
  const depth = -z
  if (depth + r < frustum.near || depth - r > frustum.far) return true
  // Distance to each side plane (normalised): a x - tan * depth <= 0 inside, and so on.
  const nx = 1 / Math.hypot(1, frustum.tanX)
  const ny = 1 / Math.hypot(1, frustum.tanY)
  if ((x - frustum.tanX * depth) * nx > r || (-x - frustum.tanX * depth) * nx > r) return true
  if ((y - frustum.tanY * depth) * ny > r || (-y - frustum.tanY * depth) * ny > r) return true
  return false
}

function visit(o: THREE.Object3D): void {
  if (!camera || nearest <= frustum.near || !o.layers.test(camera.layers)) return
  const sprite = (o as THREE.Sprite).isSprite === true
  const drawn = (o as THREE.Mesh).isMesh === true || (o as THREE.Line).isLine === true || (o as THREE.Points).isPoints === true
  if (!sprite && !drawn) return
  modelView.multiplyMatrices(camera.matrixWorldInverse, o.matrixWorld)
  if (sprite) {
    // A sprite faces the camera: a square of its scale around its position. Its nearest point is its centre's depth less its half-diagonal.
    // (Its geometry is a unit square: the half-diagonal of its x and y scale.)
    size.setFromMatrixScale(o.matrixWorld)
    const r = 0.71 * Math.max(size.x, size.y)
    v.setFromMatrixPosition(modelView)
    if (!outside(v.x, v.y, v.z, r)) nearest = Math.min(nearest, Math.max(frustum.near, -v.z - r))
    return
  }
  let box: THREE.Box3 | null
  let sphere: THREE.Sphere | null
  if ((o as THREE.SkinnedMesh).isSkinnedMesh || (o as THREE.InstancedMesh).isInstancedMesh) {
    // Skinned and instanced meshes move their vertices away from the geometry's box (a posed figure's limbs, the instances): their own box,
    // recomputed each time (the posed vertices with the skeleton's last bone matrices; all instances), in the object's space.
    const posed = o as THREE.SkinnedMesh | THREE.InstancedMesh
    posed.computeBoundingBox()
    box = posed.boundingBox
    if (!box || box.isEmpty()) return
    sphere = box.getBoundingSphere(posedSphere)
  } else {
    const geometry = (o as THREE.Mesh).geometry
    // Computed once per geometry. With morph targets, three includes their extents in both (a conservative bound for any morph weights).
    if (!geometry.boundingSphere) geometry.computeBoundingSphere()
    if (!geometry.boundingBox) geometry.computeBoundingBox()
    sphere = geometry.boundingSphere
    box = geometry.boundingBox
  }
  if (!sphere || !box || box.isEmpty()) return
  // Rejected by its bounding sphere first: outside the view, or no nearer than what is already known.
  v.copy(sphere.center).applyMatrix4(modelView)
  const r = sphere.radius * o.matrixWorld.getMaxScaleOnAxis()
  if (outside(v.x, v.y, v.z, r) || -v.z - r >= nearest) return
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
 * visible mesh's, line's or points' bounding box clipped to the view (sprites by their position and size), at least the near plane, or
 * Infinity when nothing is. A bound, from the boxes alone: no pixel is read. The scene must be in the camera view's look (editor objects
 * hidden) and its world matrices current.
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
