import * as THREE from 'three'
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

it('a skinned mesh in view counts as reaching the near plane (its posed vertices are not in its box); objects off the camera layers do not count', () => {
  const { camera, scene } = cameraAndScene()
  const geometry = new THREE.BoxGeometry(1, 1, 1)
  const skinned = new THREE.SkinnedMesh(geometry)
  skinned.position.set(0, 0, -10)
  scene.add(skinned)
  expect(nearest(scene, camera)).toBe(0.05)
  skinned.layers.set(3)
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
