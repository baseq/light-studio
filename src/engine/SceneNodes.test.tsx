;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
import ReactThreeTestRenderer from '@react-three/test-renderer'
import * as THREE from 'three'
import { createEmptyScene, createLight, createModel, createProp } from '../core/schema/factory'
import { addNode, addShot, removeNode, removeShot, setTransform, setVisible } from '../core/scene/edit'
import { useDocumentStore } from '../store/documentStore'
import { EDITOR_DEFAULTS, useEditorStore } from '../store/editorStore'
import { AssetCacheProvider } from './assets/AssetCacheProvider'
import { noEnvironments } from './assets/cacheFakes'
import { getObject, subscribeRegistry } from './objectRegistry'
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

const moved = (x: number) => ({
  position: { x, y: 0, z: 0 },
  rotation: { x: 0, y: 0, z: 0, w: 1 },
  scale: { x: 1, y: 1, z: 1 },
})
const doc = () => useDocumentStore.getState()

describe('active shot overrides', () => {
  let errors: ReturnType<typeof vi.spyOn>
  let warns: ReturnType<typeof vi.spyOn>
  beforeEach(() => {
    errors = vi.spyOn(console, 'error')
    warns = vi.spyOn(console, 'warn')
  })
  afterEach(() => {
    useEditorStore.setState({ ...EDITOR_DEFAULTS })
    errors.mockRestore()
    warns.mockRestore()
  })

  it('shows overridden transform and visibility, follows edits, and falls back when the shot is removed', async () => {
    loadAB()
    doc().apply((d) => {
      addShot(d, { id: 's1', name: 'S', notes: '', cameraId: null, overrides: {} }, null)
      setTransform(d, 's1', 'A', moved(7))
      setVisible(d, 's1', 'A', false)
    })
    useEditorStore.setState({ activeShotId: 's1' })
    const r = await ReactThreeTestRenderer.create(<SceneNodes />)
    expect(getObject('A')!.position.x).toBeCloseTo(7)
    expect(getObject('A')!.visible).toBe(false)

    await ReactThreeTestRenderer.act(async () => doc().apply((d) => setTransform(d, 's1', 'A', moved(9))))
    expect(getObject('A')!.position.x).toBeCloseTo(9)

    // The shot disappears while still active: base node is shown, nothing throws.
    await ReactThreeTestRenderer.act(async () => doc().apply((d) => removeShot(d, 's1')))
    expect(getObject('A')!.position.x).toBeCloseTo(2)
    expect(getObject('A')!.visible).toBe(true)
    expect(errors).not.toHaveBeenCalled()
    // THREE.Clock deprecation comes from the renderer libraries, not from our code.
    expect(warns.mock.calls.filter(([m]: unknown[]) => !String(m).includes('THREE.Clock'))).toEqual([])
    await r.unmount()
  })
})

it('keeps the registered object when a node is edited', async () => {
  loadAB()
  const r = await ReactThreeTestRenderer.create(<SceneNodes />)
  const before = getObject('A')
  const listener = vi.fn()
  const off = subscribeRegistry(listener)
  await ReactThreeTestRenderer.act(async () => doc().apply((d) => setTransform(d, null, 'A', moved(5))))
  expect(getObject('A')!.position.x).toBeCloseTo(5)
  expect(getObject('A')).toBe(before)
  expect(listener).not.toHaveBeenCalled()
  off()
  await r.unmount()
})

it('renders a light node as a group holding only its helper in Layout view', async () => {
  useDocumentStore.getState().load(createEmptyScene('t', 0))
  useDocumentStore.getState().apply((d) => addNode(d, { ...createLight('point', 'L'), id: 'L' }))
  const r = await ReactThreeTestRenderer.create(<SceneNodes />)
  expect(getObject('L')).toBeDefined()
  const lights: THREE.Object3D[] = []
  getObject('L')!.traverse((o) => (o as THREE.Light).isLight && lights.push(o))
  expect(lights).toEqual([])
  expect(getObject('L')!.children).toHaveLength(1)
  await r.unmount()
})

it('draws a model node as a 1 m wireframe box while its file loads', async () => {
  const id = 'a'.repeat(64)
  const doc = createEmptyScene('t', 0)
  doc.assets[id] = { id, kind: 'model', name: 'x.glb', ext: 'glb', bytes: 1 }
  useDocumentStore.getState().load(doc)
  useDocumentStore.getState().apply((d) => addNode(d, { ...createModel(id, 'M'), id: 'M' }))
  const never = { acquireModel: () => new Promise<never>(() => {}), releaseModel: () => {}, stats: () => ({ models: 0, references: 0 }), ...noEnvironments }
  const r = await ReactThreeTestRenderer.create(
    <AssetCacheProvider cache={never}>
      <SceneNodes />
    </AssetCacheProvider>,
  )
  const [placeholder] = getObject('M')!.children as THREE.Mesh[]
  expect(placeholder!.isMesh).toBe(true)
  expect(new THREE.Box3().setFromObject(placeholder!).getSize(new THREE.Vector3()).toArray()).toEqual([1, 1, 1])
  expect((placeholder!.material as THREE.MeshBasicMaterial).wireframe).toBe(true)
  await r.unmount()
})
