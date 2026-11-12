import * as THREE from 'three'
import { EDITOR_ONLY } from './metering'
import { collectShadowScene } from './ShadowFitter'

function mesh(x: number, opts: { cast?: boolean; visible?: boolean } = {}): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1))
  m.position.set(x, 0.5, 0)
  m.castShadow = opts.cast ?? true
  m.visible = opts.visible ?? true
  return m
}

it('bounds only the visible shadow-casting meshes and finds the shadow-casting lights', () => {
  const root = new THREE.Group()
  const hiddenParent = new THREE.Group()
  hiddenParent.visible = false
  hiddenParent.add(mesh(50))
  const helper = new THREE.Group()
  helper.userData[EDITOR_ONLY] = true
  helper.add(mesh(-50))
  const light = new THREE.SpotLight()
  light.castShadow = true
  const idle = new THREE.PointLight()
  root.add(mesh(0), mesh(3), mesh(20, { cast: false }), mesh(30, { visible: false }), hiddenParent, helper, light, idle)
  const { bounds, lights } = collectShadowScene(root)
  expect(bounds.min.toArray()).toEqual([-0.5, 0, -0.5])
  expect(bounds.max.toArray()).toEqual([3.5, 1, 0.5])
  expect(lights).toEqual([light])
})

it('has empty bounds when nothing casts', () => {
  const root = new THREE.Group()
  root.add(mesh(0, { cast: false }))
  expect(collectShadowScene(root).bounds.isEmpty()).toBe(true)
})

it('bounds a mesh by its own geometry, not by its children', () => {
  const root = new THREE.Group()
  const parent = mesh(0)
  parent.add(mesh(40, { cast: false })) // a non-casting child far away
  const hidden = mesh(-40, { visible: false })
  parent.add(hidden)
  root.add(parent)
  const { bounds } = collectShadowScene(root)
  expect(bounds.min.toArray()).toEqual([-0.5, 0, -0.5])
  expect(bounds.max.toArray()).toEqual([0.5, 1, 0.5])
})
