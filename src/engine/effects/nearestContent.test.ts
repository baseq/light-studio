import * as THREE from 'three'
import { vi } from 'vitest'
import { nearestContentM } from './nearestContent'

/** A 50 mm full-frame camera at the origin looking along -Z. */
function cameraAndScene() {
  const camera = new THREE.PerspectiveCamera(27, 1.5, 0.05, 500)
  camera.updateMatrixWorld(true)
  const scene = new THREE.Scene()
  return { camera, scene }
}

const nearest = (scene: THREE.Scene, camera: THREE.PerspectiveCamera) => {
  scene.updateMatrixWorld(true)
  // As rendering does: the skeletons' bone matrices follow their bones.
  scene.traverse((o) => (o as THREE.SkinnedMesh).isSkinnedMesh && (o as THREE.SkinnedMesh).skeleton.update())
  return nearestContentM(scene, camera, 36, 24, 50)
}

it('a box ahead: its front face; behind the camera or outside the view: nothing', () => {
  const { camera, scene } = cameraAndScene()
  const box = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1))
  box.position.set(0, 0, -5)
  scene.add(box)
  expect(nearest(scene, camera)).toBeCloseTo(4.5, 9)
  box.position.set(0, 0, 5)
  expect(nearest(scene, camera)).toBe(Infinity)
  box.position.set(30, 0, -5)
  expect(nearest(scene, camera)).toBe(Infinity)
})

it('counts lines, points and sprites, not only meshes', () => {
  for (const make of [
    () => new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(-1, 0, 0), new THREE.Vector3(1, 0, 0)])),
    () => new THREE.Points(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, 0, 0)])),
  ]) {
    const { camera, scene } = cameraAndScene()
    const o = make()
    o.position.set(0, 0, -3)
    scene.add(o)
    expect(nearest(scene, camera)).toBeCloseTo(3, 9)
  }
  const { camera, scene } = cameraAndScene()
  const sprite = new THREE.Sprite()
  sprite.position.set(0, 0, -3)
  sprite.scale.set(0.2, 0.2, 1)
  scene.add(sprite)
  expect(nearest(scene, camera)).toBeLessThan(3)
  expect(nearest(scene, camera)).toBeGreaterThan(2.8)
})

/** A unit box skinned to one bone, the bone moved `offset` from its bind pose (the posed box is the geometry's box moved by it). */
function skinnedBox(at: THREE.Vector3, offset: THREE.Vector3) {
  const geometry = new THREE.BoxGeometry(1, 1, 1)
  const count = geometry.attributes.position!.count
  geometry.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(new Uint16Array(count * 4), 4))
  const weights = new Float32Array(count * 4)
  for (let i = 0; i < count; i++) weights[i * 4] = 1
  geometry.setAttribute('skinWeight', new THREE.Float32BufferAttribute(weights, 4))
  const mesh = new THREE.SkinnedMesh(geometry)
  const bone = new THREE.Bone()
  mesh.add(bone)
  mesh.position.copy(at)
  mesh.updateMatrixWorld(true)
  mesh.bind(new THREE.Skeleton([bone]))
  bone.position.copy(offset)
  mesh.updateMatrixWorld(true)
  mesh.skeleton.update()
  return mesh
}

it('a skinned mesh: by its posed box, in view, out of view and behind the camera', () => {
  const { camera, scene } = cameraAndScene()
  // Posed 2 m toward the camera from its bind pose at 10 m: its front face at 7.5 m, not the geometry box's 9.5 m.
  const posed = skinnedBox(new THREE.Vector3(0, 0, -10), new THREE.Vector3(0, 0, 2))
  scene.add(posed)
  expect(nearest(scene, camera)).toBeCloseTo(7.5, 6)
  posed.position.set(40, 0, -10)
  expect(nearest(scene, camera)).toBe(Infinity)
  posed.position.set(0, 0, 10)
  expect(nearest(scene, camera)).toBe(Infinity)
  posed.position.set(0, 0, -10)
  posed.layers.set(3)
  expect(nearest(scene, camera)).toBe(Infinity)
})

it('the posed box of a skinned mesh is computed once while its pose stays, again when a bone moves, and never while it is out of view', () => {
  const { camera, scene } = cameraAndScene()
  const posed = skinnedBox(new THREE.Vector3(0, 0, -10), new THREE.Vector3(0, 0, 2))
  scene.add(posed)
  const computed = vi.spyOn(posed, 'computeBoundingBox')
  for (let frame = 0; frame < 10; frame++) expect(nearest(scene, camera)).toBeCloseTo(7.5, 6)
  expect(computed).toHaveBeenCalledTimes(1)
  // One bone moves 1 m nearer: computed again, and the new pose's front counts.
  posed.skeleton.bones[0]!.position.z += 1
  expect(nearest(scene, camera)).toBeCloseTo(6.5, 6)
  expect(computed).toHaveBeenCalledTimes(2)
  // Moved out of the view (and posed anew there): rejected by its conservative bound, never computed.
  posed.position.set(60, 0, -10)
  posed.skeleton.bones[0]!.position.x += 0.5
  for (let frame = 0; frame < 3; frame++) expect(nearest(scene, camera)).toBe(Infinity)
  expect(computed).toHaveBeenCalledTimes(2)
})

it('the box of an instanced mesh is computed once while its instances stay, again when one moves', () => {
  const { camera, scene } = cameraAndScene()
  const instanced = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), undefined, 2)
  instanced.setMatrixAt(0, new THREE.Matrix4().makeTranslation(0, 0, -10))
  instanced.setMatrixAt(1, new THREE.Matrix4().makeTranslation(0, 0, -6))
  scene.add(instanced)
  const computed = vi.spyOn(instanced, 'computeBoundingBox')
  for (let frame = 0; frame < 10; frame++) expect(nearest(scene, camera)).toBeCloseTo(5.5, 6)
  expect(computed).toHaveBeenCalledTimes(1)
  instanced.setMatrixAt(1, new THREE.Matrix4().makeTranslation(0, 0, -4))
  instanced.instanceMatrix.needsUpdate = true
  expect(nearest(scene, camera)).toBeCloseTo(3.5, 6)
  expect(computed).toHaveBeenCalledTimes(2)
})

it('an instanced mesh: by the box of all its instances, in view, out of view and behind the camera', () => {
  const { camera, scene } = cameraAndScene()
  const instanced = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), undefined, 2)
  instanced.setMatrixAt(0, new THREE.Matrix4().makeTranslation(0, 0, -10))
  instanced.setMatrixAt(1, new THREE.Matrix4().makeTranslation(0, 0, -6))
  scene.add(instanced)
  expect(nearest(scene, camera)).toBeCloseTo(5.5, 6)
  instanced.position.set(60, 0, 0)
  expect(nearest(scene, camera)).toBe(Infinity)
  instanced.position.set(0, 0, 20)
  expect(nearest(scene, camera)).toBe(Infinity)
})

it('the nearest of several, wherever they are in the scene graph', () => {
  const { camera, scene } = cameraAndScene()
  const group = new THREE.Group()
  group.position.set(0, 0, -2)
  scene.add(group)
  for (const z of [-8, -1, -20]) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.2, 0.2))
    m.position.set(0, 0, z)
    group.add(m)
  }
  expect(nearest(scene, camera)).toBeCloseTo(2.9, 6)
})
