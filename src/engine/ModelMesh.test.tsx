// @vitest-environment jsdom
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
import ReactThreeTestRenderer from '@react-three/test-renderer'
import { useEffect } from 'react'
import * as THREE from 'three'
import { addNode, updateNode } from '../core/scene/edit'
import { createEmptyScene, createModel } from '../core/schema/factory'
import { useDocumentStore } from '../store/documentStore'
import { useEditorStore } from '../store/editorStore'
import { clayMaterialFor } from './clay'
import { useModelStatus, type ModelStatus } from './assets/modelStatus'
import { AssetCacheProvider } from './assets/AssetCacheProvider'
import { noEnvironments } from './assets/cacheFakes'
import { AssetError, createAssetCache, type AssetCache } from './assets/assetCache'
import { EDITOR_ONLY } from './metering'
import { getObject } from './objectRegistry'
import { SceneNodes } from './SceneNodes'

const ID = 'b'.repeat(64)

/** What the panels read: node M's status through the hook, as last rendered. */
let statusOfM: ModelStatus | undefined
function StatusProbe() {
  const status = useModelStatus('M')
  useEffect(() => {
    statusOfM = status
  }, [status])
  return null
}
const statusOf = (id: string) => (id === 'M' ? statusOfM : undefined)

function template() {
  const geometry = new THREE.BoxGeometry(1, 1, 1)
  const material = new THREE.MeshStandardMaterial()
  const scene = new THREE.Group()
  scene.add(new THREE.Mesh(geometry, material))
  return { geometry, material, scene, size: new THREE.Vector3(1, 1, 1), box: { min: { x: -0.5, y: -0.5, z: -0.5 }, max: { x: 0.5, y: 0.5, z: 0.5 } } }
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
      <StatusProbe />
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
  const t = { scene, size: new THREE.Vector3(1, 1, 1), box: { min: { x: -0.5, y: -0.5, z: -0.5 }, max: { x: 0.5, y: 0.5, z: 0.5 } } }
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
      <StatusProbe />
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
      <StatusProbe />
    </AssetCacheProvider>,
  )
  await ReactThreeTestRenderer.act(async () => {})
  const placeholder = getObject('M')!.children[0] as THREE.Mesh
  expect((placeholder.material as THREE.MeshBasicMaterial).color.getHexString()).not.toBe('ff3b30')
  expect(statusOf('M')).toEqual({ state: 'loading' })
  await r.unmount()
})

it('through the app wiring (one cache whose blob source comes and goes) a model is loading, not missing, loads when the source arrives, and stays when it goes', async () => {
  const doc = createEmptyScene('t', 0)
  doc.assets[ID] = { id: ID, kind: 'model', name: 'x.glb', ext: 'glb', bytes: 1 }
  useDocumentStore.getState().load(doc)
  useDocumentStore.getState().apply((d) => addNode(d, { ...createModel(ID, 'M'), id: 'M' }))
  const cache = createAssetCache({ getBlob: null, parseModel: () => Promise.resolve(template().scene) })
  const r = await ReactThreeTestRenderer.create(
    <AssetCacheProvider cache={cache}>
      <SceneNodes />
      <StatusProbe />
    </AssetCacheProvider>,
  )
  await ReactThreeTestRenderer.act(async () => {})
  const placeholder = getObject('M')!.children[0] as THREE.Mesh
  expect((placeholder.material as THREE.MeshBasicMaterial).color.getHexString()).not.toBe('ff3b30')
  expect(statusOf('M')).toEqual({ state: 'loading' })
  // Storage arrives: the same cache is given it, and the model loads without a remount.
  await ReactThreeTestRenderer.act(async () => cache.setBlobSource(() => Promise.resolve(new Blob([new Uint8Array(4)]))))
  await ReactThreeTestRenderer.act(async () => {})
  // The drawer's Size fields need its box in its own space, where it starts as well as how big (size-in-metres design).
  expect(statusOf('M')).toMatchObject({ state: 'ready', box: { min: { y: expect.closeTo(-0.5, 6) }, max: { y: expect.closeTo(0.5, 6) } } })
  const shown = getObject('M')!.children[0]
  // Storage goes away (saving stopped): what is on screen stays.
  await ReactThreeTestRenderer.act(async () => cache.setBlobSource(null))
  await ReactThreeTestRenderer.act(async () => {})
  expect(statusOf('M')).toMatchObject({ state: 'ready' })
  expect(getObject('M')!.children[0]).toBe(shown)
  await r.unmount()
})

describe('clay on a model', () => {
  const meshesOf = (id: string) => {
    const out: THREE.Mesh[] = []
    getObject(id)!.traverse((o) => (o as THREE.Mesh).isMesh && out.push(o as THREE.Mesh))
    return out
  }
  const mount = (cache: AssetCache) =>
    ReactThreeTestRenderer.create(
      <AssetCacheProvider cache={cache}>
        <SceneNodes />
      </AssetCacheProvider>,
    )

  afterEach(() => useEditorStore.setState({ clay: false }))

  it('swaps the instance\'s own materials, never the template\'s, and puts them back when clay turns off', async () => {
    const { t, cache } = load(true)
    const r = await mount(cache)
    await ReactThreeTestRenderer.act(async () => {})
    expect(meshesOf('M')[0]!.material).toBe(t.material)
    await ReactThreeTestRenderer.act(async () => useEditorStore.getState().setClay(true))
    expect(meshesOf('M')[0]!.material).toBe(clayMaterialFor(t.material))
    expect((t.scene.children[0] as THREE.Mesh).material).toBe(t.material)
    await ReactThreeTestRenderer.act(async () => useEditorStore.getState().setClay(false))
    expect(meshesOf('M')[0]!.material).toBe(t.material)
    await r.unmount()
  })

  it('is correct for an instance mounted, or a model finished loading, while clay is on', async () => {
    useEditorStore.setState({ clay: true })
    const { t, cache } = load(true)
    const r = await mount(cache)
    await ReactThreeTestRenderer.act(async () => {})
    expect(meshesOf('M')[0]!.material).toBe(clayMaterialFor(t.material))
    await r.unmount()
  })

  it('is correct after the model\'s asset changes while clay is on', async () => {
    const other = 'c'.repeat(64)
    const first = template()
    const second = template()
    const byId: Record<string, ReturnType<typeof template>> = { [ID]: first, [other]: second }
    const cache: AssetCache = { acquireModel: (id) => Promise.resolve(byId[id]!), releaseModel: () => {}, stats: () => ({ models: 1, references: 1 }), ...noEnvironments }
    const doc = createEmptyScene('t', 0)
    doc.assets[ID] = { id: ID, kind: 'model', name: 'x.glb', ext: 'glb', bytes: 1 }
    doc.assets[other] = { id: other, kind: 'model', name: 'y.glb', ext: 'glb', bytes: 1 }
    useDocumentStore.getState().load(doc)
    useDocumentStore.getState().apply((d) => addNode(d, { ...createModel(ID, 'M'), id: 'M' }))
    useEditorStore.setState({ clay: true })
    const r = await mount(cache)
    await ReactThreeTestRenderer.act(async () => {})
    expect(meshesOf('M')[0]!.material).toBe(clayMaterialFor(first.material))
    await ReactThreeTestRenderer.act(async () => useDocumentStore.getState().apply((d) => updateNode(d, null, 'M', { assetId: other })))
    await ReactThreeTestRenderer.act(async () => {})
    expect(meshesOf('M')[0]!.material).toBe(clayMaterialFor(second.material))
    await r.unmount()
  })

  it('handles a multi-material mesh and a skinned mesh', async () => {
    const a = new THREE.MeshStandardMaterial({ color: 'red' })
    const b = new THREE.MeshStandardMaterial({ color: 'green' })
    const bone = new THREE.Bone()
    const skinned = new THREE.SkinnedMesh(new THREE.BoxGeometry(1, 1, 1), a)
    skinned.add(bone)
    skinned.bind(new THREE.Skeleton([bone]))
    const scene = new THREE.Group()
    scene.add(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), [a, b]), skinned)
    const t = { scene, size: new THREE.Vector3(1, 1, 1), box: { min: { x: -0.5, y: -0.5, z: -0.5 }, max: { x: 0.5, y: 0.5, z: 0.5 } } }
    const cache: AssetCache = { acquireModel: () => Promise.resolve(t), releaseModel: () => {}, stats: () => ({ models: 1, references: 1 }), ...noEnvironments }
    const doc = createEmptyScene('t', 0)
    doc.assets[ID] = { id: ID, kind: 'model', name: 'x.glb', ext: 'glb', bytes: 1 }
    useDocumentStore.getState().load(doc)
    useDocumentStore.getState().apply((d) => addNode(d, { ...createModel(ID, 'M'), id: 'M' }))
    useEditorStore.setState({ clay: true })
    const r = await mount(cache)
    await ReactThreeTestRenderer.act(async () => {})
    const [multi, skin] = meshesOf('M')
    expect(multi!.material).toEqual([clayMaterialFor(a), clayMaterialFor(b)])
    expect((skin as THREE.SkinnedMesh).isSkinnedMesh).toBe(true)
    expect(skin!.material).toBe(clayMaterialFor(a))
    await r.unmount()
  })
})

it.each([
  ['loading', { acquireModel: () => new Promise<never>(() => {}) }],
  ['missing', { acquireModel: () => Promise.reject(new AssetError('missing', 'gone')) }],
])('the %s placeholder ignores exposure and is an editor object: not metered, not in the shadow bounds', async (_name, behaviour) => {
  const log = vi.spyOn(console, 'error').mockImplementation(() => {})
  const doc = createEmptyScene('t', 0)
  doc.assets[ID] = { id: ID, kind: 'model', name: 'x.glb', ext: 'glb', bytes: 1 }
  useDocumentStore.getState().load(doc)
  useDocumentStore.getState().apply((d) => addNode(d, { ...createModel(ID, 'M'), id: 'M' }))
  const cache: AssetCache = { releaseModel: () => {}, stats: () => ({ models: 0, references: 0 }), ...noEnvironments, ...behaviour }
  const r = await ReactThreeTestRenderer.create(
    <AssetCacheProvider cache={cache}>
      <SceneNodes />
    </AssetCacheProvider>,
  )
  await ReactThreeTestRenderer.act(async () => {})
  const placeholder = getObject('M')!.children[0] as THREE.Mesh
  expect((placeholder.material as THREE.MeshBasicMaterial).toneMapped).toBe(false)
  expect(placeholder.userData[EDITOR_ONLY]).toBe(true)
  await r.unmount()
  log.mockRestore()
})
