;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
import ReactThreeTestRenderer from '@react-three/test-renderer'
import * as THREE from 'three'
import { addNode, updateNode } from '../core/scene/edit'
import { wallTransform } from '../core/scene/walls'
import { createEmptyScene, createWall } from '../core/schema/factory'
import type { WallNode } from '../core/schema/types'
import { useDocumentStore } from '../store/documentStore'
import { getObject } from './objectRegistry'
import { SceneNodes } from './SceneNodes'

function loadWall(): WallNode {
  const w = { ...createWall({ x: 0, z: 0 }, { x: 4, z: 0 }, 'Wall 1')!, id: 'w' }
  useDocumentStore.getState().load(createEmptyScene('t', 0))
  useDocumentStore.getState().apply((d) => addNode(d, w))
  return w
}

function wallMesh(): THREE.Mesh {
  let mesh: THREE.Mesh | null = null
  getObject('w')!.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) mesh = o as THREE.Mesh
  })
  if (!mesh) throw new Error('no wall mesh')
  return mesh
}

/** The world box of a mesh's geometry. */
function worldBox(mesh: THREE.Mesh): THREE.Box3 {
  mesh.updateWorldMatrix(true, false)
  mesh.geometry.computeBoundingBox()
  return mesh.geometry.boundingBox!.clone().applyMatrix4(mesh.matrixWorld)
}

it('casts and receives shadows, with a matte material in the wall’s colour', async () => {
  loadWall()
  const r = await ReactThreeTestRenderer.create(<SceneNodes />)
  const mesh = wallMesh()
  expect(mesh.castShadow).toBe(true)
  expect(mesh.receiveShadow).toBe(true)
  const m = mesh.material as THREE.MeshStandardMaterial
  expect(m.isMeshStandardMaterial).toBe(true)
  expect(m.metalness).toBe(0)
  expect(m.color.getHexString()).toBe(new THREE.Color('#b3b3b3').getHexString())
  await r.unmount()
})

it('is a box placed by wallTransform: 4 x 2.5 x 0.1 standing on the floor from (0, 0) to (4, 0)', async () => {
  const w = loadWall()
  const r = await ReactThreeTestRenderer.create(<SceneNodes />)
  const t = wallTransform(w)
  const g = getObject('w')!
  expect(g.userData.nodeId).toBe('w')
  expect(g.position.toArray()).toEqual([t.position.x, t.position.y, t.position.z])
  expect(g.scale.toArray()).toEqual([t.scale.x, t.scale.y, t.scale.z])
  expect(g.quaternion.toArray()).toEqual([t.rotation.x, t.rotation.y, t.rotation.z, t.rotation.w])
  const box = worldBox(wallMesh())
  for (const [got, want] of [[box.min, [0, 0, -0.05]], [box.max, [4, 2.5, 0.05]]] as const) {
    expect(got.x).toBeCloseTo(want[0], 9)
    expect(got.y).toBeCloseTo(want[1], 9)
    expect(got.z).toBeCloseTo(want[2], 9)
  }
  await r.unmount()
})

it('follows an edit of its ends, height and thickness', async () => {
  loadWall()
  const r = await ReactThreeTestRenderer.create(<SceneNodes />)
  await ReactThreeTestRenderer.act(async () =>
    useDocumentStore.getState().apply((d) => updateNode(d, null, 'w', { start: { x: 1, z: 1 }, end: { x: 1, z: -2 }, height: 3, thickness: 0.2 })),
  )
  const box = worldBox(wallMesh())
  expect(box.min.x).toBeCloseTo(0.9, 9)
  expect(box.max.x).toBeCloseTo(1.1, 9)
  expect(box.min.z).toBeCloseTo(-2, 9)
  expect(box.max.z).toBeCloseTo(1, 9)
  expect(box.min.y).toBeCloseTo(0, 9)
  expect(box.max.y).toBeCloseTo(3, 9)
  await r.unmount()
})

it('a joined end is drawn half a thickness longer, closing the outer corner; a free end is not; the wall’s ends stay', async () => {
  loadWall()
  useDocumentStore.getState().apply((d) => addNode(d, { ...createWall({ x: 4, z: 0 }, { x: 4, z: 3 }, 'Wall 2')!, id: 'v' }))
  const r = await ReactThreeTestRenderer.create(<SceneNodes />)
  const box = worldBox(wallMesh())
  expect(box.min.x).toBeCloseTo(0, 9)
  expect(box.max.x).toBeCloseTo(4.05, 9)
  let v: THREE.Mesh | null = null
  getObject('v')!.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) v = o as THREE.Mesh
  })
  const bv = worldBox(v!)
  expect(bv.min.z).toBeCloseTo(-0.05, 9)
  expect(bv.max.z).toBeCloseTo(3, 9)
  expect((useDocumentStore.getState().doc.nodes.w as WallNode).end).toEqual({ x: 4, z: 0 })
  // Moved apart, the ends are free again.
  await ReactThreeTestRenderer.act(async () => useDocumentStore.getState().apply((d) => updateNode(d, null, 'v', { start: { x: 4, z: 1 } })))
  expect(worldBox(wallMesh()).max.x).toBeCloseTo(4, 9)
  await r.unmount()
})
