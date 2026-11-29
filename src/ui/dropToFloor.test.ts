import * as THREE from 'three'
import { addNode } from '../core/scene/edit'
import { createEmptyScene, createProp } from '../core/schema/factory'
import type { PlacedNode } from '../core/schema/types'
import { registerObject, SCENE_ROOT_ID } from '../engine/objectRegistry'
import { useDocumentStore } from '../store/documentStore'
import { EDITOR_DEFAULTS, useEditorStore } from '../store/editorStore'
import { dropSelectedToFloor } from './actions'

const S = () => useDocumentStore.getState()
const unregister: (() => void)[] = []

beforeEach(() => {
  S().setReadOnly(false)
  S().load(createEmptyScene('t', 0, { width: 6, depth: 6, height: 3 }))
  useEditorStore.setState({ ...EDITOR_DEFAULTS })
})
afterEach(() => {
  for (const u of unregister.splice(0)) u()
})

it('To floor rests an object whose geometry sits above its origin on the floor, its origin below y = 0 (M3 Task 5b, review M1)', () => {
  const node = { ...createProp('box', 'Box 1'), id: 'b' }
  node.transform.position = { x: 1, y: 1, z: 0 }
  S().apply((d) => addNode(d, node))
  const root = new THREE.Group()
  const object = new THREE.Group()
  object.position.set(1, 1, 0)
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1))
  mesh.position.y = 0.7 // spans 0.2 .. 1.2 above the origin
  object.add(mesh)
  root.add(object)
  unregister.push(registerObject(SCENE_ROOT_ID, root), registerObject('b', object))
  useEditorStore.getState().select('b')
  dropSelectedToFloor((S().doc.nodes.b as PlacedNode).transform)
  const p = (S().doc.nodes.b as PlacedNode).transform.position
  expect(p.y).toBeCloseTo(-0.2, 9)
  expect(p.x).toBe(1)
})
