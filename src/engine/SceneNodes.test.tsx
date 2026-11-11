import ReactThreeTestRenderer from '@react-three/test-renderer'
import * as THREE from 'three'
import { createEmptyScene, createProp } from '../core/schema/factory'
import { removeNode, setVisible, addNode } from '../core/scene/edit'
import { useDocumentStore } from '../store/documentStore'
import { getObject } from './objectRegistry'
import { SceneNodes } from './SceneNodes'

function loadAB() {
  const a = { ...createProp('box', 'A'), id: 'A' }
  a.transform.position = { x: 2, y: 0, z: 0 }
  const b = { ...createProp('sphere', 'B'), id: 'B', parentId: 'A' }
  b.transform.position = { x: 1, y: 0, z: 0 }
  const doc = createEmptyScene('t', 0)
  useDocumentStore.getState().load(doc)
  useDocumentStore.getState().apply((d) => {
    addNode(d, a)
    addNode(d, b)
  })
}

it('nests children and applies local transforms', async () => {
  loadAB()
  const r = await ReactThreeTestRenderer.create(<SceneNodes />)
  const world = new THREE.Vector3()
  getObject('B')!.updateWorldMatrix(true, false)
  getObject('B')!.getWorldPosition(world)
  expect(world.x).toBeCloseTo(3)
  expect(getObject('B')!.parent).toBe(getObject('A'))
  expect(getObject('A')!.userData.nodeId).toBe('A')
  await r.unmount()
})

it('hides invisible nodes and removes deleted ones', async () => {
  loadAB()
  const r = await ReactThreeTestRenderer.create(<SceneNodes />)
  expect(getObject('A')!.visible).toBe(true)
  await ReactThreeTestRenderer.act(async () => useDocumentStore.getState().apply((d) => setVisible(d, null, 'A', false)))
  expect(getObject('A')!.visible).toBe(false)
  await ReactThreeTestRenderer.act(async () => useDocumentStore.getState().apply((d) => removeNode(d, 'A')))
  expect(getObject('A')).toBeUndefined()
  expect(getObject('B')).toBeUndefined()
  await r.unmount()
})
