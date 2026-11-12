;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
import ReactThreeTestRenderer from '@react-three/test-renderer'
import * as THREE from 'three'
import { addNode } from '../core/scene/edit'
import { createEmptyScene, createModel } from '../core/schema/factory'
import { useDocumentStore } from '../store/documentStore'
import { getModelStatus } from './assets/modelStatus'
import { AssetCacheProvider } from './assets/AssetCacheProvider'
import { noEnvironments } from './assets/cacheFakes'
import type { AssetCache } from './assets/assetCache'
import { getObject } from './objectRegistry'
import { SceneNodes } from './SceneNodes'

const ID = 'b'.repeat(64)

function template() {
  const geometry = new THREE.BoxGeometry(1, 1, 1)
  const material = new THREE.MeshStandardMaterial()
  const scene = new THREE.Group()
  scene.add(new THREE.Mesh(geometry, material))
  return { geometry, material, scene, size: new THREE.Vector3(1, 1, 1) }
}

function load(cast: boolean) {
  const t = template()
  const cache: AssetCache = { acquireModel: () => Promise.resolve(t), releaseModel: () => {}, stats: () => ({ models: 1, references: 1 }), ...noEnvironments }
  const doc = createEmptyScene('t', 0)
  doc.assets[ID] = { id: ID, kind: 'model', name: 'x.glb', ext: 'glb', bytes: 1 }
  useDocumentStore.getState().load(doc)
  useDocumentStore.getState().apply((d) => addNode(d, { ...createModel(ID, 'M'), id: 'M', castShadow: cast, receiveShadow: false }))
  return { t, cache }
}

it('draws a clone that shares the template geometry and material, and never disposes them itself', async () => {
  const { t, cache } = load(true)
  const geometryDispose = vi.spyOn(t.geometry, 'dispose')
  const materialDispose = vi.spyOn(t.material, 'dispose')
  const r = await ReactThreeTestRenderer.create(
    <AssetCacheProvider cache={cache}>
      <SceneNodes />
    </AssetCacheProvider>,
  )
  await ReactThreeTestRenderer.act(async () => {})
  const meshes: THREE.Mesh[] = []
  getObject('M')!.traverse((o) => (o as THREE.Mesh).isMesh && meshes.push(o as THREE.Mesh))
  expect(meshes).toHaveLength(1)
  expect(meshes[0]!.geometry).toBe(t.geometry)
  expect(meshes[0]!.material).toBe(t.material)
  expect(meshes[0]).not.toBe(t.scene.children[0])
  expect(meshes[0]!.castShadow).toBe(true)
  expect(meshes[0]!.receiveShadow).toBe(false)
  await r.unmount()
  expect(geometryDispose).not.toHaveBeenCalled()
  expect(materialDispose).not.toHaveBeenCalled()
})

it('unmounting an instance frees the clone\'s instance buffers, not the template\'s shared geometry or material', async () => {
  const geometry = new THREE.BoxGeometry(1, 1, 1)
  const material = new THREE.MeshStandardMaterial()
  const inst = new THREE.InstancedMesh(geometry, material, 3)
  const scene = new THREE.Group()
  scene.add(inst)
  const t = { scene, size: new THREE.Vector3(1, 1, 1) }
  const cache: AssetCache = { acquireModel: () => Promise.resolve(t), releaseModel: () => {}, stats: () => ({ models: 1, references: 1 }), ...noEnvironments }
  const doc = createEmptyScene('t', 0)
  doc.assets[ID] = { id: ID, kind: 'model', name: 'x.glb', ext: 'glb', bytes: 1 }
  useDocumentStore.getState().load(doc)
  useDocumentStore.getState().apply((d) => addNode(d, { ...createModel(ID, 'M'), id: 'M' }))
  const geometryDispose = vi.spyOn(geometry, 'dispose')
  const materialDispose = vi.spyOn(material, 'dispose')
  const instDispose = vi.spyOn(THREE.InstancedMesh.prototype, 'dispose')
  const r = await ReactThreeTestRenderer.create(
    <AssetCacheProvider cache={cache}>
      <SceneNodes />
    </AssetCacheProvider>,
  )
  await ReactThreeTestRenderer.act(async () => {})
  const clones: THREE.Object3D[] = []
  getObject('M')!.traverse((o) => (o as THREE.InstancedMesh).isInstancedMesh && clones.push(o))
  expect(clones).toHaveLength(1)
  expect(clones[0]).not.toBe(inst)
  await r.unmount()
  expect(instDispose.mock.contexts).toEqual([clones[0]])
  expect(geometryDispose).not.toHaveBeenCalled()
  expect(materialDispose).not.toHaveBeenCalled()
  instDispose.mockRestore()
})

it('with no asset source the node shows the neutral placeholder and is not marked as a missing file', async () => {
  const doc = createEmptyScene('t', 0)
  doc.assets[ID] = { id: ID, kind: 'model', name: 'x.glb', ext: 'glb', bytes: 1 }
  useDocumentStore.getState().load(doc)
  useDocumentStore.getState().apply((d) => addNode(d, { ...createModel(ID, 'M'), id: 'M' }))
  const r = await ReactThreeTestRenderer.create(
    <AssetCacheProvider cache={null}>
      <SceneNodes />
    </AssetCacheProvider>,
  )
  await ReactThreeTestRenderer.act(async () => {})
  const placeholder = getObject('M')!.children[0] as THREE.Mesh
  expect((placeholder.material as THREE.MeshBasicMaterial).color.getHexString()).not.toBe('ff3b30')
  expect(getModelStatus('M')).toEqual({ state: 'loading' })
  await r.unmount()
})
