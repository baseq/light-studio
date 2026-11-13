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

/** A skinned or instanced mesh's box, and what it was computed from (compared exactly: no pose change can go unseen). */
type PosedCache = { key: Float32Array; version: number; geometry: THREE.BufferGeometry; box: THREE.Box3 }
const posedCaches = new WeakMap<THREE.Object3D, PosedCache>()
const boneTransform = new THREE.Matrix4()
const boneSphere = new THREE.Sphere()
const viewSphere = new THREE.Sphere()

/**
 * A bound of a skinned mesh's posed vertices without visiting them, in the object's space: each vertex is a weighted average (weights
 * summing to 1) of its bind-pose position moved by each of its bones, so it lies in the convex hull of the bind-pose bounding sphere moved
 * by every bone; the sphere around all those spheres holds it.
 */
function skinnedBound(mesh: THREE.SkinnedMesh, out: THREE.Sphere): THREE.Sphere | null {
  const geometry = mesh.geometry
  if (!geometry.boundingSphere) geometry.computeBoundingSphere()
  const rest = geometry.boundingSphere
  if (!rest) return null
  const m = mesh.skeleton.boneMatrices
  if (!m) return null
  out.makeEmpty()
  for (let i = 0; i < mesh.skeleton.bones.length; i++) {
    boneTransform.fromArray(m, i * 16).premultiply(mesh.bindMatrixInverse).multiply(mesh.bindMatrix)
    boneSphere.copy(rest).applyMatrix4(boneTransform)
    out.union(boneSphere)
  }
  return out
}

/** Whether the pose a skinned or instanced mesh's box was computed from is still its pose; stores the current one when not. */
function samePose(o: THREE.SkinnedMesh | THREE.InstancedMesh, cache: PosedCache | undefined): PosedCache {
  const skinned = (o as THREE.SkinnedMesh).isSkinnedMesh === true
  const bones = skinned ? (o as THREE.SkinnedMesh).skeleton.boneMatrices : null
  const length = bones ? bones.length + 32 : 0
  const position = o.geometry.attributes.position
  const positionVersion = !position ? 0 : (position as THREE.InterleavedBufferAttribute).isInterleavedBufferAttribute ? (position as THREE.InterleavedBufferAttribute).data.version : (position as THREE.BufferAttribute).version
  const version = skinned ? positionVersion : (o as THREE.InstancedMesh).instanceMatrix.version
  if (!cache || cache.key.length !== length) {
    cache = { key: new Float32Array(length), version: -1, geometry: o.geometry, box: new THREE.Box3() }
    posedCaches.set(o, cache)
  }
  let same = cache.version === version && cache.geometry === o.geometry
  if (bones) {
    const k = cache.key
    const s = o as THREE.SkinnedMesh
    for (let i = 0; i < bones.length; i++) if (k[i] !== bones[i]) { same = false; k[i] = bones[i]! }
    for (let i = 0; i < 16; i++) {
      if (k[bones.length + i] !== s.bindMatrix.elements[i]) { same = false; k[bones.length + i] = s.bindMatrix.elements[i]! }
      if (k[bones.length + 16 + i] !== s.bindMatrixInverse.elements[i]) { same = false; k[bones.length + 16 + i] = s.bindMatrixInverse.elements[i]! }
    }
  }
  if (!same) {
    o.computeBoundingBox()
    if (o.boundingBox) cache.box.copy(o.boundingBox)
    cache.version = version
    cache.geometry = o.geometry
  }
  return cache
}

/** A skinned or instanced mesh's box in its own space, or null when it is out of the view by a bound that needs no vertex. */
function posedBox(o: THREE.SkinnedMesh | THREE.InstancedMesh, toView: THREE.Matrix4): THREE.Box3 | null {
  if ((o as THREE.SkinnedMesh).isSkinnedMesh) {
    const bound = skinnedBound(o as THREE.SkinnedMesh, viewSphere)
    if (bound && !bound.isEmpty()) {
      bound.applyMatrix4(toView)
      if (outside(bound.center.x, bound.center.y, bound.center.z, bound.radius)) return null
    }
  }
  return samePose(o, posedCaches.get(o)).box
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
    // Skinned and instanced meshes move their vertices away from the geometry's box (a posed figure's limbs, the instances): their own box
    // (the posed vertices with the skeleton's bone matrices as last rendered; all instances), in the object's space, kept until the pose
    // changes. A skinned mesh is first tested against the view by a bound that needs no vertex: out of view, nothing is computed.
    box = posedBox(o as THREE.SkinnedMesh | THREE.InstancedMesh, modelView)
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
