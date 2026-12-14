import * as THREE from 'three'
import type { Box } from '../core/scene/placement'
import { forwardOf } from '../core/scene/aim'
import { addNode, addShot, setActiveCamera, setTarget, updateNode } from '../core/scene/edit'
import { createCamera, createEmptyScene, createProp } from '../core/schema/factory'
import type { CameraNode, Transform } from '../core/schema/types'
import type { CameraPose } from '../engine/cameraPose'
import { registerObject } from '../engine/objectRegistry'
import { notePlanFitted, planFitPending } from '../engine/plan/PlanCamera'
import { setLiveViews } from '../engine/views/viewState'
import { useDocumentStore } from '../store/documentStore'
import { EDITOR_DEFAULTS, useEditorStore } from '../store/editorStore'
import { addCamera, deleteSelected, duplicateSelected, makeCameraActive, setCameraFromView } from './actions'

const camera = vi.hoisted(() => ({ pose: null as CameraPose | null }))
vi.mock('../engine/cameraPose', () => ({ getCameraPose: () => camera.pose }))
const obstacles = vi.hoisted(() => ({ boxes: null as Box[] | null }))
vi.mock('../engine/obstacleBoxes', () => ({ getObstacleBoxes: () => obstacles.boxes }))

const S = () => useDocumentStore.getState()
const cameras = () => Object.values(S().doc.nodes).filter((n): n is CameraNode => n.kind === 'camera')

beforeEach(() => {
  S().setReadOnly(false)
  S().load(createEmptyScene('t', 0))
  useEditorStore.setState({ ...EDITOR_DEFAULTS })
})
afterEach(() => {
  obstacles.boxes = null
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

describe('addCamera in view of the editor camera', () => {
  // The default editor view: from (4, 3, 6) at the origin.
  const editorPose = (): CameraPose => {
    const len = Math.hypot(4, 3, 6)
    return { position: { x: 4, y: 3, z: 6 }, direction: { x: -4 / len, y: -3 / len, z: -6 / len }, rotation: { x: 0, y: 0, z: 0, w: 1 }, target: { x: 0, y: 0, z: 0 } }
  }
  const forward = (q: { x: number; y: number; z: number; w: number }) => new THREE.Vector3(0, 0, -1).applyQuaternion(new THREE.Quaternion(q.x, q.y, q.z, q.w))

  // A 1 m box at the origin (its top, 1 m, is the aim point); an obstacle box carries its node id like the real ones.
  const table = (id = 't', x = 0, z = 0) => ({ id, kind: 'prop', min: { x: x - 0.5, y: 0, z: z - 0.5 }, max: { x: x + 0.5, y: 1, z: z + 0.5 } })
  const looksAt = (c: CameraNode, at: { x: number; y: number; z: number }) => {
    const p = c.transform.position
    return forward(c.transform.rotation).angleTo(new THREE.Vector3(at.x - p.x, at.y - p.y, at.z - p.z).normalize())
  }
  const flat = (p: { x: number; z: number }, q: { x: number; z: number } = { x: 0, z: 0 }) => Math.hypot(p.x - q.x, p.z - q.z)

  it('stands toward the editor camera from the subject, at 60% of the view’s 7.2 m (in front of it), 1.6 m up, looking at its top (camera-placement rules 1, 2, 4)', () => {
    camera.pose = editorPose()
    obstacles.boxes = [table()] as never
    addCamera()
    const c = cameras()[0]!
    const p = c.transform.position
    expect(p.y).toBe(1.6)
    expect(flat(p)).toBeCloseTo(0.6 * Math.hypot(4, 6), 9)
    // On the line toward the eye (4, 6) seen from above.
    expect(p.x / p.z).toBeCloseTo(4 / 6, 9)
    expect(looksAt(c, { x: 0, y: 1, z: 0 })).toBeLessThan(1e-7)
  })
  it('a second camera is 30° round to the view’s left, a third 30° to the right, all as far from the subject and looking at it (rule 3)', () => {
    camera.pose = editorPose()
    obstacles.boxes = [table()] as never
    addCamera()
    addCamera()
    addCamera()
    const [a, b, c] = cameras()
    const angle = (n: CameraNode) => Math.atan2(n.transform.position.x, n.transform.position.z)
    // Looking from (4, 6) toward the origin, the view's left is along (-6, 4): a smaller atan2(x, z).
    expect(angle(a!) - angle(b!)).toBeCloseTo(Math.PI / 6, 9)
    expect(angle(c!) - angle(a!)).toBeCloseTo(Math.PI / 6, 9)
    for (const n of [a!, b!, c!]) {
      expect(flat(n.transform.position)).toBeCloseTo(0.6 * Math.hypot(4, 6), 9)
      expect(looksAt(n, { x: 0, y: 1, z: 0 })).toBeLessThan(1e-7)
    }
  })
  it('the selected object is the subject, even when another is nearer the view’s floor point (rule 1)', () => {
    camera.pose = editorPose()
    obstacles.boxes = [table('near'), table('far', 5, -5)] as never
    S().apply((d) => {
      addNode(d, { ...createProp('box', 'Near'), id: 'near' })
      addNode(d, { ...createProp('box', 'Far'), id: 'far' })
    })
    useEditorStore.getState().select('far')
    addCamera()
    const c = cameras()[0]!
    expect(looksAt(c, { x: 5, y: 1, z: -5 })).toBeLessThan(1e-7)
    expect(flat(c.transform.position, { x: 5, z: -5 })).toBeGreaterThanOrEqual(2.5 - 1e-9)
  })
  it('the next camera keeps the subject of the selected aimed camera: select the far table, add from the ring twice, both circle it (final review)', () => {
    camera.pose = editorPose()
    obstacles.boxes = [table('near'), table('far', 5, -5)] as never
    S().apply((d) => {
      addNode(d, { ...createProp('box', 'Near'), id: 'near' })
      addNode(d, { ...createProp('box', 'Far'), id: 'far' })
    })
    useEditorStore.getState().select('far')
    addCamera(undefined, { aimed: true })
    // Camera 1 is now selected; the next add takes its subject.
    addCamera(undefined, { aimed: true })
    const [a, b] = cameras()
    for (const c of [a!, b!]) {
      expect(c.target).toEqual({ x: 5, y: 1, z: -5 })
      expect(looksAt(c, { x: 5, y: 1, z: -5 })).toBeLessThan(1e-7)
    }
    const from = (c: CameraNode) => Math.atan2(c.transform.position.x - 5, c.transform.position.z + 5)
    expect(Math.abs(from(b!) - from(a!))).toBeCloseTo(Math.PI / 6, 9)
  })
  it('from a ring it is aimed at the subject; a hold’s floor point puts it there, looking at the subject (rules 4 and 5)', () => {
    camera.pose = editorPose()
    obstacles.boxes = [table()] as never
    addCamera({ x: -3, y: 0, z: 2 }, { aimed: true })
    const c = cameras()[0]!
    expect(c.transform.position).toEqual({ x: -3, y: 1.6, z: 2 })
    expect(c.target).toEqual({ x: 0, y: 1, z: 0 })
    expect(looksAt(c, { x: 0, y: 1, z: 0 })).toBeLessThan(1e-7)
  })
})

describe('addCamera never lands on an existing camera', () => {
  const editorPose = (): CameraPose => {
    const len = Math.hypot(4, 3, 6)
    return { position: { x: 4, y: 3, z: 6 }, direction: { x: -4 / len, y: -3 / len, z: -6 / len }, rotation: { x: 0, y: 0, z: 0, w: 1 }, target: { x: 0, y: 0, z: 0 } }
  }
  const apart = (a: CameraNode, b: CameraNode) => Math.hypot(a.transform.position.x - b.transform.position.x, a.transform.position.y - b.transform.position.y, a.transform.position.z - b.transform.position.z)

  it('add A, add B, delete A, add C: no two cameras are within 0.5 m', () => {
    camera.pose = editorPose()
    addCamera()
    addCamera()
    const a = cameras().find((c) => c.name === 'Camera 1')!
    useEditorStore.getState().select(a.id)
    deleteSelected()
    addCamera()
    const all = cameras()
    expect(all).toHaveLength(2)
    expect(apart(all[0]!, all[1]!)).toBeGreaterThanOrEqual(0.5)
  })
  it('twelve cameras added in a row, with a prop in view, are all at least 0.5 m apart', () => {
    camera.pose = editorPose()
    obstacles.boxes = [{ min: { x: -0.5, y: 0, z: -0.5 }, max: { x: 0.5, y: 1, z: 0.5 } }]
    for (let i = 0; i < 12; i++) addCamera()
    const all = cameras()
    for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) expect(apart(all[i]!, all[j]!)).toBeGreaterThanOrEqual(0.5)
  })
  it('without a canvas a second camera steps aside from the factory place too', () => {
    addCamera()
    addCamera()
    const [a, b] = cameras()
    expect(apart(a!, b!)).toBeGreaterThanOrEqual(0.5)
  })
  it('compares against where a camera is shown in the active shot', () => {
    camera.pose = editorPose()
    addCamera()
    const first = cameras()[0]!
    S().apply((d) => addShot(d, { id: 'shot', name: 'S', notes: '', cameraId: null, overrides: {} }, null))
    S().apply((d) => updateNode(d, 'shot', first.id, { transform: { ...first.transform, position: { x: 9, y: 1.6, z: 9 } } }))
    useEditorStore.setState({ activeShotId: 'shot' })
    addCamera()
    // in the shot the first camera is far away, so the new one takes the free start point, which is where the first one is in the base scene
    const second = cameras().find((c) => c.id !== first.id)!
    expect(Math.hypot(second.transform.position.x - first.transform.position.x, second.transform.position.z - first.transform.position.z)).toBeLessThan(0.01)
  })
})

describe('duplicate', () => {
  it('a duplicated camera is not the active camera, and undoing the duplicate leaves the active camera alone', () => {
    addCamera()
    const first = cameras()[0]!.id
    useEditorStore.getState().select(first)
    duplicateSelected()
    expect(cameras()).toHaveLength(2)
    expect(S().doc.activeCameraId).toBe(first)
    S().undo()
    expect(cameras()).toHaveLength(1)
    expect(S().doc.activeCameraId).toBe(first)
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

describe('the small plan shows a camera added outside it (old minor D7)', () => {
  const rect = { x: 0, y: 0, width: 200, height: 200 }
  const live = (inset: 'editor' | null) =>
    setLiveViews({ device: { editor: rect, camera: null, arrangement: 'inset' } as never, css: { editor: rect, camera: null, gate: null, legend: null }, arrangement: 'inset', inset, pixelRatio: 1 })
  afterEach(() => setLiveViews(null))
  it('a camera added outside the small plan fits it again; one added inside leaves the view (and its pinch) alone', () => {
    live('editor')
    useEditorStore.setState({ planView: { centre: { x: 0, z: 0 }, metresPerPixel: 0.01 } }) // 2 m across
    notePlanFitted()
    addCamera({ x: 0.2, y: 1.6, z: 0.2 })
    expect(planFitPending()).toBe(false)
    addCamera({ x: 5, y: 1.6, z: 0 })
    expect(planFitPending()).toBe(true)
  })
  it('the full-size plan, which frames the whole set, is left alone', () => {
    live(null)
    useEditorStore.setState({ planView: { centre: { x: 0, z: 0 }, metresPerPixel: 0.01 } })
    notePlanFitted()
    addCamera({ x: 5, y: 1.6, z: 0 })
    expect(planFitPending()).toBe(false)
  })
})

describe('setCameraFromView', () => {
  const quat = new THREE.Quaternion().setFromEuler(new THREE.Euler(-0.3, 0.8, 0.1, 'YXZ'))
  const pose = (): CameraPose => ({ position: { x: 1.5, y: 2.25, z: -3 }, direction: { x: 0, y: 0, z: -1 }, rotation: { x: quat.x, y: quat.y, z: quat.z, w: quat.w }, target: { x: 0, y: 0, z: 0 } })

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
  it('an aimed camera set from a view looking straight down keeps the view’s heading (the top of the picture), not another (old minor D1)', () => {
    addCamera()
    const c = cameras()[0]!
    S().apply((d) => setTarget(d, null, c.id, { x: 0, y: 0, z: 0 }))
    // Straight down, the top of the picture towards +X (yaw -90°).
    const down = new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI / 2, -Math.PI / 2, 0, 'YXZ'))
    camera.pose = { position: { x: 1, y: 3, z: 1 }, direction: { x: 0, y: -1, z: 0 }, rotation: { x: down.x, y: down.y, z: down.z, w: down.w }, target: { x: 1, y: 0, z: 1 } }
    setCameraFromView(c.id, (S().doc.nodes[c.id] as CameraNode).transform)
    const r = (S().doc.nodes[c.id] as CameraNode).transform.rotation
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(new THREE.Quaternion(r.x, r.y, r.z, r.w))
    // The picture's top still points to +X on the floor.
    expect(up.x).toBeGreaterThan(0.9)
    expect(Math.abs(up.z)).toBeLessThan(0.1)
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
  it('an aimed camera stays aimed: its target moves onto the view’s centre line at the same distance (aim-lock design, rule 7)', () => {
    addCamera()
    const c = cameras()[0]!
    S().apply((d) => setTarget(d, null, c.id, { x: 0, y: 1.6, z: 0 }))
    const distance = Math.hypot(c.transform.position.x, c.transform.position.y - 1.6, c.transform.position.z)
    camera.pose = pose()
    const aimedBefore = structuredClone(S().doc.nodes[c.id] as CameraNode)
    setCameraFromView(c.id, (S().doc.nodes[c.id] as CameraNode).transform)
    const n = S().doc.nodes[c.id] as CameraNode
    expect(n.transform.position).toEqual({ x: 1.5, y: 2.25, z: -3 })
    const f = new THREE.Vector3(0, 0, -1).applyQuaternion(quat)
    expect(n.target).not.toBeNull()
    expect(n.target!.x).toBeCloseTo(1.5 + f.x * distance, 6)
    expect(n.target!.y).toBeCloseTo(2.25 + f.y * distance, 6)
    expect(n.target!.z).toBeCloseTo(-3 + f.z * distance, 6)
    expect(forwardOf(n.transform.rotation).x).toBeCloseTo(f.x, 6)
    expect(forwardOf(n.transform.rotation).y).toBeCloseTo(f.y, 6)
    // One undo step: one Undo puts both the position and the target back.
    S().undo()
    expect((S().doc.nodes[c.id] as CameraNode).transform).toEqual(aimedBefore.transform)
    expect((S().doc.nodes[c.id] as CameraNode).target).toEqual(aimedBefore.target)
  })
  it('an aimed camera set from a high view looking steeply down looks where the view looked, though its old distance reaches under the floor (final review I2)', () => {
    addCamera()
    const c = cameras()[0]!
    S().apply((d) => setTarget(d, null, c.id, { x: 0, y: 1.6, z: -6 })) // about 10 m away
    const steep = new THREE.Quaternion().setFromEuler(new THREE.Euler(-1.0, 0.3, 0, 'YXZ'))
    camera.pose = { position: { x: 1, y: 5, z: 2 }, direction: { x: 0, y: -1, z: 0 }, rotation: { x: steep.x, y: steep.y, z: steep.z, w: steep.w }, target: { x: 0, y: 0, z: 0 } }
    setCameraFromView(c.id, (S().doc.nodes[c.id] as CameraNode).transform)
    const n = S().doc.nodes[c.id] as CameraNode
    const want = new THREE.Vector3(0, 0, -1).applyQuaternion(steep)
    const f = forwardOf(n.transform.rotation)
    expect(f.x).toBeCloseTo(want.x, 6)
    expect(f.y).toBeCloseTo(want.y, 6)
    expect(f.z).toBeCloseTo(want.z, 6)
    expect(n.target!.y).toBeGreaterThanOrEqual(0)
  })
  it('an aimed camera set from a view looking straight down stays aimed and finite', () => {
    addCamera()
    const c = cameras()[0]!
    S().apply((d) => setTarget(d, null, c.id, { x: 0, y: 1.6, z: 0 }))
    const down = new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI / 2, 0, 0, 'YXZ'))
    camera.pose = { position: { x: 0, y: 4, z: 0 }, direction: { x: 0, y: -1, z: 0 }, rotation: { x: down.x, y: down.y, z: down.z, w: down.w }, target: { x: 0, y: 0, z: 0 } }
    setCameraFromView(c.id, (S().doc.nodes[c.id] as CameraNode).transform)
    const n = S().doc.nodes[c.id] as CameraNode
    expect(n.target).not.toBeNull()
    for (const v of [...Object.values(n.target!), ...Object.values(n.transform.rotation)]) expect(Number.isFinite(v)).toBe(true)
    expect(n.target!.y).toBeLessThan(4)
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

describe('at most four cameras per scene', () => {
  const fill = (n: number) => {
    for (let i = 0; i < n; i++) S().apply((d) => addNode(d, { ...createCamera(`Camera ${i + 1}`), id: `c${i}` }))
    S().load(S().doc)
  }
  it('addCamera adds a fourth camera but refuses a fifth: nothing added, no undo step', () => {
    fill(3)
    addCamera()
    expect(cameras()).toHaveLength(4)
    S().load(S().doc)
    addCamera()
    expect(cameras()).toHaveLength(4)
    expect(S().canUndo).toBe(false)
  })
  it('duplicating a selected camera at the limit does nothing; a prop still duplicates', () => {
    fill(4)
    useEditorStore.getState().select('c0')
    duplicateSelected()
    expect(cameras()).toHaveLength(4)
    expect(S().canUndo).toBe(false)
    expect(useEditorStore.getState().selectedId).toBe('c0')
    S().apply((d) => addNode(d, { ...createProp('box', 'Box'), id: 'b' }))
    useEditorStore.getState().select('b')
    duplicateSelected()
    expect(Object.values(S().doc.nodes).filter((n) => n.kind === 'prop')).toHaveLength(2)
  })
  it('a scene that already holds more opens unchanged', () => {
    fill(6)
    expect(cameras()).toHaveLength(6)
    addCamera()
    expect(cameras()).toHaveLength(6)
  })
})
