import * as THREE from 'three'
import { addNode } from '../core/scene/edit'
import { createEmptyScene, createProp } from '../core/schema/factory'
import { useDocumentStore } from '../store/documentStore'
import { EDITOR_DEFAULTS, useEditorStore } from '../store/editorStore'
import { commitTransform, readTransform } from './commitTransform'

const S = () => useDocumentStore.getState()
const p = createProp('box', 'P')

beforeEach(() => {
  useEditorStore.setState({ ...EDITOR_DEFAULTS })
  S().load(createEmptyScene('t', 0))
  S().apply((d) => addNode(d, p))
})

it('writes the object transform as one history entry', () => {
  const o = new THREE.Object3D()
  o.position.set(1, 2, 3)
  o.quaternion.setFromEuler(new THREE.Euler(0, Math.PI / 2, 0))
  o.scale.set(2, 2, 2)
  commitTransform(p.id, o)
  const t = S().doc.nodes[p.id]!.transform
  expect(t.position).toEqual({ x: 1, y: 2, z: 3 })
  expect(t.scale).toEqual({ x: 2, y: 2, z: 2 })
  expect(t.rotation.y).toBeCloseTo(Math.SQRT1_2)
  expect(t.rotation.w).toBeCloseTo(Math.SQRT1_2)
  S().undo()
  expect(S().doc.nodes[p.id]!.transform).toEqual(p.transform)
})

it('clamps a collapsed scale', () => {
  const o = new THREE.Object3D()
  o.scale.set(0, -3, 1)
  expect(readTransform(o).scale).toEqual({ x: 0.001, y: 0.001, z: 1 })
})

it('adds no history entry when the transform is unchanged', () => {
  const o = new THREE.Object3D()
  o.position.set(0, 0.5, 0)
  S().load(S().doc) // clear history
  commitTransform(p.id, o)
  expect(S().canUndo).toBe(false)
})
