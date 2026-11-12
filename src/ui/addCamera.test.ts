import * as THREE from 'three'
import { addNode, addShot, setActiveCamera } from '../core/scene/edit'
import { createCamera, createEmptyScene, createProp } from '../core/schema/factory'
import type { CameraNode, Transform } from '../core/schema/types'
import type { CameraPose } from '../engine/cameraPose'
import { registerObject } from '../engine/objectRegistry'
import { useDocumentStore } from '../store/documentStore'
import { EDITOR_DEFAULTS, useEditorStore } from '../store/editorStore'
import { addCamera, deleteSelected, makeCameraActive, setCameraFromView } from './actions'

const camera = vi.hoisted(() => ({ pose: null as CameraPose | null }))
vi.mock('../engine/cameraPose', () => ({ getCameraPose: () => camera.pose }))

const S = () => useDocumentStore.getState()
const cameras = () => Object.values(S().doc.nodes).filter((n): n is CameraNode => n.kind === 'camera')

beforeEach(() => {
  S().setReadOnly(false)
  S().load(createEmptyScene('t', 0))
  useEditorStore.setState({ ...EDITOR_DEFAULTS })
})
afterEach(() => {
  camera.pose = null
})

describe('addCamera', () => {
  it('adds "Camera 1" at (0, 1.6, 4), selects it and makes it the active camera; one undo removes both', () => {
    addCamera()
    const [c] = cameras()
    expect(c?.name).toBe('Camera 1')
    expect(c?.transform.position).toEqual({ x: 0, y: 1.6, z: 4 })
    expect(useEditorStore.getState().selectedId).toBe(c?.id)
    expect(S().doc.activeCameraId).toBe(c?.id)
    S().undo()
    expect(cameras()).toHaveLength(0)
    expect(S().doc.activeCameraId).toBeNull()
    S().redo()
    expect(S().doc.activeCameraId).toBe(cameras()[0]?.id)
  })
  it('a second camera is numbered and leaves the active camera alone', () => {
    addCamera()
    const first = cameras()[0]!.id
    addCamera()
    expect(cameras().map((c) => c.name).sort()).toEqual(['Camera 1', 'Camera 2'])
    expect(S().doc.activeCameraId).toBe(first)
  })
  it('does nothing in a read-only scene', () => {
    S().setReadOnly(true)
    addCamera()
    expect(cameras()).toHaveLength(0)
  })
})

describe('active camera', () => {
  it('Make active changes it in one undo step', () => {
    addCamera()
    addCamera()
    const [a, b] = cameras()
    makeCameraActive(b!.id)
    expect(S().doc.activeCameraId).toBe(b!.id)
    S().undo()
    expect(S().doc.activeCameraId).toBe(a!.id)
  })
  it('deleting the active camera moves it to the first remaining camera, in one undo step; deleting the last leaves none', () => {
    addCamera()
    addCamera()
    const [a, b] = cameras()
    useEditorStore.getState().select(a!.id)
    deleteSelected()
    expect(S().doc.activeCameraId).toBe(b!.id)
    S().undo()
    expect(S().doc.activeCameraId).toBe(a!.id)
    expect(cameras()).toHaveLength(2)
    S().apply((d) => setActiveCamera(d, b!.id))
    useEditorStore.getState().select(b!.id)
    deleteSelected()
    useEditorStore.getState().select(a!.id)
    deleteSelected()
    expect(S().doc.activeCameraId).toBeNull()
  })
})

describe('setCameraFromView', () => {
  const quat = new THREE.Quaternion().setFromEuler(new THREE.Euler(-0.3, 0.8, 0.1, 'YXZ'))
  const pose = (): CameraPose => ({ position: { x: 1.5, y: 2.25, z: -3 }, direction: { x: 0, y: 0, z: -1 }, rotation: { x: quat.x, y: quat.y, z: quat.z, w: quat.w } })

  it("gives a camera with no parent exactly the editor camera's position and orientation, in one undo step", () => {
    addCamera()
    const c = cameras()[0]!
    camera.pose = pose()
    const before = c.transform
    setCameraFromView(c.id, before)
    const t = (S().doc.nodes[c.id] as CameraNode).transform
    expect(t.position).toEqual({ x: 1.5, y: 2.25, z: -3 })
    expect(t.rotation).toEqual({ x: quat.x, y: quat.y, z: quat.z, w: quat.w })
    expect(t.scale).toEqual(before.scale)
    S().undo()
    expect((S().doc.nodes[c.id] as CameraNode).transform).toEqual(before)
  })
  it('does nothing without a canvas', () => {
    addCamera()
    const c = cameras()[0]!
    setCameraFromView(c.id, c.transform)
    expect((S().doc.nodes[c.id] as CameraNode).transform).toEqual(c.transform)
  })
  it('a camera inside a parent gets the local transform that has the editor camera world pose', () => {
    S().apply((d) => addNode(d, { ...createProp('box', 'P'), id: 'parent' }))
    S().apply((d) => addNode(d, { ...createCamera('C'), id: 'child', parentId: 'parent' }))
    const parent = new THREE.Group()
    parent.position.set(10, 0, 5)
    parent.quaternion.setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 2)
    const child = new THREE.Group()
    parent.add(child)
    parent.updateMatrixWorld(true)
    const unregister = registerObject('child', child)
    camera.pose = pose()
    const current = (S().doc.nodes.child as CameraNode).transform as Transform
    setCameraFromView('child', current)
    const t = (S().doc.nodes.child as CameraNode).transform
    child.position.set(t.position.x, t.position.y, t.position.z)
    child.quaternion.set(t.rotation.x, t.rotation.y, t.rotation.z, t.rotation.w)
    parent.updateMatrixWorld(true)
    const world = child.getWorldPosition(new THREE.Vector3())
    expect(world.x).toBeCloseTo(1.5, 9)
    expect(world.y).toBeCloseTo(2.25, 9)
    expect(world.z).toBeCloseTo(-3, 9)
    expect(child.getWorldQuaternion(new THREE.Quaternion()).angleTo(quat)).toBeLessThan(1e-9)
    unregister()
  })
  it('writes into the active shot like any transform edit: the override, not the base', () => {
    addCamera()
    const c = cameras()[0]!
    S().apply((d) => addShot(d, { id: 'shot', name: 'Shot', notes: '', cameraId: null, overrides: {} }, null))
    useEditorStore.setState({ activeShotId: 'shot' })
    camera.pose = pose()
    setCameraFromView(c.id, c.transform)
    expect(S().doc.shots.shot?.overrides[c.id]?.transform?.position.x).toBe(1.5)
    expect((S().doc.nodes[c.id] as CameraNode).transform.position).toEqual({ x: 0, y: 1.6, z: 4 })
  })
})
