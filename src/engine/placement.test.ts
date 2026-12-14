import * as THREE from 'three'
import { NOT_A_SURFACE } from './editorOnly'
import { dropHeight } from './placement'

function box(y: number, parent: THREE.Object3D): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial())
  m.position.set(0, y, 0)
  parent.add(m)
  return m
}

it('drops a floating box to the floor', () => {
  const root = new THREE.Group()
  expect(dropHeight(box(3, root), root)).toBeCloseTo(-2.5)
})

it('rests on a box directly below', () => {
  const root = new THREE.Group()
  box(0.5, root) // top at y = 1
  expect(dropHeight(box(3, root), root)).toBeCloseTo(-1.5)
})

it('ignores its own children', () => {
  const root = new THREE.Group()
  const group = new THREE.Group()
  root.add(group)
  group.position.set(0, 3, 0)
  const top = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial())
  group.add(top)
  box(-1.5, group) // hangs below inside the same group (world y 1..2): not a surface
  // bbox spans y 1..3.5, so the floor is the only surface and the drop is -1
  expect(dropHeight(group, root)).toBeCloseTo(-1)
})

it('still rests on an ordinary mesh next to an editor helper', () => {
  const root = new THREE.Group()
  const helper = new THREE.Group()
  helper.userData.editorOnly = true
  root.add(helper)
  box(2, helper)
  box(0.5, root)
  expect(dropHeight(box(3, root), root)).toBeCloseTo(-1.5)
})

it("passes through a soft box's body to what is below it (owner decision, 2026-12-14)", () => {
  const root = new THREE.Group()
  const body = new THREE.Group()
  body.userData[NOT_A_SURFACE] = true
  root.add(body)
  box(2, body) // a lamp's box hanging at y 1.5..2.5: not a surface
  box(0.5, root) // a table, top at y = 1
  expect(dropHeight(box(3, root), root)).toBeCloseTo(-1.5)
})
