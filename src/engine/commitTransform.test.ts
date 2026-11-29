import * as THREE from 'three'
import { addNode, setTransform } from '../core/scene/edit'
import { createEmptyScene, createProp, createWall } from '../core/schema/factory'
import { useDocumentStore } from '../store/documentStore'
import { EDITOR_DEFAULTS, useEditorStore } from '../store/editorStore'
import { commitTransform, readTransform, restoreTransform } from './commitTransform'
import type { PlacedNode, WallNode } from '../core/schema/types'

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
  const t = (S().doc.nodes[p.id] as PlacedNode).transform
  expect(t.position).toEqual({ x: 1, y: 2, z: 3 })
  expect(t.scale).toEqual({ x: 2, y: 2, z: 2 })
  expect(t.rotation.y).toBeCloseTo(Math.SQRT1_2)
  expect(t.rotation.w).toBeCloseTo(Math.SQRT1_2)
  S().undo()
  expect((S().doc.nodes[p.id] as PlacedNode).transform).toEqual(p.transform)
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

it('puts an object back at its stored transform (a held gizmo drag dropped), so committing then adds no history entry', () => {
  S().apply((d) => setTransform(d, null, p.id, { ...p.transform, position: { x: 1, y: 0.5, z: -2 } }))
  S().load(S().doc) // clear history
  const o = new THREE.Object3D()
  o.position.set(1.04, 0.5, -1.97)
  o.scale.set(1.2, 1, 1)
  o.quaternion.setFromEuler(new THREE.Euler(0, 0.1, 0))
  restoreTransform(p.id, o)
  expect(o.position.toArray()).toEqual([1, 0.5, -2])
  expect(o.scale.toArray()).toEqual([p.transform.scale.x, p.transform.scale.y, p.transform.scale.z])
  expect(o.quaternion.toArray()).toEqual([p.transform.rotation.x, p.transform.rotation.y, p.transform.rotation.z, p.transform.rotation.w])
  commitTransform(p.id, o)
  expect(S().canUndo).toBe(false)
})

it('leaves the object of a node that is gone alone', () => {
  const o = new THREE.Object3D()
  o.position.set(9, 9, 9)
  restoreTransform('missing', o)
  expect(o.position.toArray()).toEqual([9, 9, 9])
})

describe('a wall (moved by the 3D move handle or by dragging its middle in the plan)', () => {
  const placed = () => {
    S().apply((d) => addNode(d, { ...createWall({ x: 0, z: 0 }, { x: 4, z: 0 }, 'Wall 1')!, id: 'w' }))
    S().load(S().doc)
    const o = new THREE.Object3D()
    restoreTransform('w', o)
    return o
  }
  const wall = () => S().doc.nodes.w as WallNode

  it('is moved along the floor by its object’s move, both ends, in one undo step; height, turn and scale stay the wall’s', () => {
    const o = placed()
    expect(o.position.toArray()).toEqual([2, 1.25, 0])
    expect(o.scale.toArray()).toEqual([4, 2.5, 0.1])
    o.position.set(3, 2, -1)
    o.scale.set(1, 1, 1)
    commitTransform('w', o)
    expect(wall().start).toEqual({ x: 1, z: -1 })
    expect(wall().end).toEqual({ x: 5, z: -1 })
    expect(wall().height).toBe(2.5)
    S().undo()
    expect(wall().start).toEqual({ x: 0, z: 0 })
    expect(S().canUndo).toBe(false)
  })

  it('an object put back where it was adds no undo step', () => {
    const o = placed()
    commitTransform('w', o)
    expect(S().canUndo).toBe(false)
  })
})
