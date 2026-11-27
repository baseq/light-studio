import * as THREE from 'three'
import { registerObject, SCENE_ROOT_ID } from './objectRegistry'
import { pickScene } from './scenePick'

/** The scene as SceneNodes builds it: a registered root group, one group per node with its id, meshes inside. */
function scene() {
  const s = new THREE.Scene()
  const root = new THREE.Group()
  s.add(root)
  const node = (id: string, at: [number, number, number], parent: THREE.Object3D = root) => {
    const g = new THREE.Group()
    g.userData = { nodeId: id }
    g.position.set(...at)
    g.add(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1)))
    parent.add(g)
    return g
  }
  const camera = new THREE.PerspectiveCamera(50, 4 / 3, 0.05, 500)
  camera.position.set(0, 2, 6)
  camera.lookAt(0, 0.5, 0)
  return { s, root, node, camera, done: registerObject(SCENE_ROOT_ID, root) }
}

let done: (() => void) | null = null
afterEach(() => done?.())

/** The page-independent pointer (normalised device coordinates) at which a world point appears. */
const ndcOf = (camera: THREE.Camera, p: [number, number, number]) => {
  camera.updateMatrixWorld()
  const v = new THREE.Vector3(...p).project(camera)
  return { x: v.x, y: v.y }
}

it('picks the node under the pointer, and where the ray meets the floor', () => {
  const t = scene()
  done = t.done
  t.node('box', [0, 0.5, 0])
  const hit = pickScene(t.camera, ndcOf(t.camera, [0, 0.5, 0]))
  expect(hit.nodeId).toBe('box')
  // The ray from (0, 2, 6) through (0, 0.5, 0) drops 1.5 in 6: it meets y = 0 at z = 6 - 6 * 2 / 1.5 = -2.
  expect(hit.floorPoint!.x).toBeCloseTo(0, 9)
  expect(hit.floorPoint!.y).toBe(0)
  expect(hit.floorPoint!.z).toBeCloseTo(-2, 9)
})

it('gives no node on empty floor, and the floor point under the pointer', () => {
  const t = scene()
  done = t.done
  t.node('box', [0, 0.5, 0])
  const hit = pickScene(t.camera, ndcOf(t.camera, [2.5, 0, 1]))
  expect(hit.nodeId).toBeNull()
  expect(hit.floorPoint!.x).toBeCloseTo(2.5, 9)
  expect(hit.floorPoint!.z).toBeCloseTo(1, 9)
})

it('gives no floor point when the ray never meets the floor (above the horizon)', () => {
  const t = scene()
  done = t.done
  expect(pickScene(t.camera, { x: 0, y: 0.99 })).toEqual({ nodeId: null, floorPoint: null })
})

it('skips hidden nodes (as tap-to-select does) and picks the innermost node of a nested one', () => {
  const t = scene()
  done = t.done
  // In front of the child, across the ray to its centre, but hidden.
  const front = t.node('front', [0, 0.8, 2.5])
  front.visible = false
  const parent = t.node('parent', [0, 0.5, -3])
  t.node('child', [0, 0, 3], parent)
  expect(pickScene(t.camera, ndcOf(t.camera, [0, 0.5, 0])).nodeId).toBe('child')
  front.visible = true
  expect(pickScene(t.camera, ndcOf(t.camera, [0, 0.5, 0])).nodeId).toBe('front')
})

it('picks nothing without a registered scene', () => {
  const camera = new THREE.PerspectiveCamera()
  camera.position.set(0, 2, 6)
  camera.lookAt(0, 0, 0)
  expect(pickScene(camera, { x: 0, y: 0 }).nodeId).toBeNull()
})
