import { addNode, setActiveCamera } from '../../core/scene/edit'
import { createBoard, createCamera, createFrame, createEmptyScene, createLight, createModel, createProp, createWall } from '../../core/schema/factory'
import type { CameraPose } from '../../engine/cameraPose'
import type { PlacedNode, SceneNode } from '../../core/schema/types'
import type { ObstacleBox } from '../../engine/obstacleBoxes'
import { forwardOf } from '../../core/scene/aim'
import { setTarget } from '../../core/scene/edit'
import { useDocumentStore } from '../../store/documentStore'
import { EDITOR_DEFAULTS, useEditorStore } from '../../store/editorStore'
import { ADD_HERE_REACH_M, addRingItems, AIMED_ROTATE_REASON, objectRingItems, optionItems, runRingItem, UNAVAILABLE_REASON } from './stageRings'
import { releaseAim } from '../actions'

const camera = vi.hoisted(() => ({ pose: null as CameraPose | null }))
vi.mock('../../engine/cameraPose', () => ({ getCameraPose: () => camera.pose }))
// The props and models a new light or camera can be aimed at (none unless a test sets them).
const obstacles = vi.hoisted(() => ({ boxes: null as ObstacleBox[] | null }))
vi.mock('../../engine/obstacleBoxes', () => ({ getObstacleBoxes: () => obstacles.boxes }))

const S = () => useDocumentStore.getState()
const E = () => useEditorStore.getState()
const labels = (items: { label: string }[]) => items.map((i) => i.label)
const item = (items: { label: string; disabled?: boolean; on?: boolean; reason?: string }[], label: string) => items.find((i) => i.label === label)!
const nodes = () => Object.values(S().doc.nodes) as PlacedNode[]
const add = (n: SceneNode) => {
  S().apply((d) => addNode(d, n))
  S().load(S().doc) // a clean history: what a ring item does is then the only undo step
  return n
}
const none = { floorPoint: null, nodeId: null }

beforeEach(() => {
  S().setReadOnly(false)
  S().load(createEmptyScene('t', 0))
  useEditorStore.setState({ ...EDITOR_DEFAULTS })
  camera.pose = null
  obstacles.boxes = null
})

describe('add rings: each stage’s items in the order of the spec’s table (7.2), adding only (rings-add-only design, rule 1)', () => {
  it('Set', () => {
    expect(labels(addRingItems('set'))).toEqual(['Box', 'Sphere', 'Cylinder', 'Plane', 'Wall', 'Import model', 'Grey ball', 'Chrome ball'])
  })
  it('Light', () => {
    expect(labels(addRingItems('light'))).toEqual(['Sun', 'Moon', 'Fresnel spot', 'Monolight', 'Large soft box', 'Small LED panel', 'Practical bulb', 'Bounce board', 'Flag', 'Diffusion frame'])
  })
  it('Camera', () => {
    expect(labels(addRingItems('camera'))).toEqual(['Camera'])
  })
  it('item ids are the labels, unique within a ring or menu', () => {
    for (const stage of ['set', 'light', 'camera'] as const) {
      for (const items of [addRingItems(stage), optionItems(stage)]) {
        expect(items.map((i) => i.id)).toEqual(labels(items))
        expect(new Set(labels(items)).size).toBe(items.length)
      }
    }
  })
  it('in a read-only scene every adding item is disabled; the options are not', () => {
    S().setReadOnly(true)
    for (const stage of ['set', 'light', 'camera'] as const) expect(addRingItems(stage).every((i) => i.disabled)).toBe(true)
    expect(item(optionItems('set'), 'Snap settings').disabled).toBeFalsy()
    expect(item(optionItems('light'), 'Lit view').disabled).toBeFalsy()
    expect(item(optionItems('camera'), 'Split view').disabled).toBeFalsy()
  })
  it('Import model is disabled without an import (no storage yet)', () => {
    expect(item(addRingItems('set'), 'Import model').disabled).toBe(true)
    expect(item(addRingItems('set', { canImport: true }), 'Import model').disabled).toBeFalsy()
  })
})

describe('the Options menu’s items (rings-add-only design, rule 2)', () => {
  it('each stage’s settings, in order', () => {
    expect(labels(optionItems('set'))).toEqual(['Snap settings'])
    expect(labels(optionItems('light'))).toEqual(['Layout view', 'Lit view', 'Clay view', 'Environment', 'Snap settings'])
    expect(labels(optionItems('camera'))).toEqual(['Editor view', 'Camera view', 'Split view', 'Inset view', 'Depth of field', 'False colour', 'Frame guides', 'Quality'])
  })
  it('the view items show which is on', () => {
    useEditorStore.setState({ viewMode: 'lit', clay: false, viewLayout: 'split', depthOfField: true, falseColour: false })
    const light = optionItems('light')
    expect([item(light, 'Layout view').on, item(light, 'Lit view').on, item(light, 'Clay view').on]).toEqual([false, true, false])
    useEditorStore.setState({ clay: true })
    expect(item(optionItems('light'), 'Clay view').on).toBe(true)
    expect(item(optionItems('light'), 'Lit view').on).toBe(false)
    const cam = optionItems('camera')
    expect([item(cam, 'Editor view').on, item(cam, 'Camera view').on, item(cam, 'Split view').on, item(cam, 'Inset view').on]).toEqual([false, false, true, false])
    useEditorStore.setState({ viewLayout: 'inset' })
    expect(item(optionItems('camera'), 'Inset view').on).toBe(true)
    expect([item(cam, 'Depth of field').on, item(cam, 'False colour').on]).toEqual([true, false])
  })
  it('Snap settings is an action, not a toggle (the Transform bar and the sheet toggle snapping)', () => {
    expect(item(optionItems('set'), 'Snap settings').on).toBeUndefined()
  })
  it('Depth of field and False colour are disabled without a camera view, or when the device cannot do them', () => {
    expect(item(optionItems('camera'), 'Depth of field').disabled).toBe(true)
    useEditorStore.setState({ viewLayout: 'split' })
    expect(item(optionItems('camera'), 'Depth of field').disabled).toBe(false)
    useEditorStore.setState({ depthOfFieldUnavailable: true, falseColourUnavailable: true })
    expect(item(optionItems('camera'), 'Depth of field').disabled).toBe(true)
    expect(item(optionItems('camera'), 'False colour').disabled).toBe(true)
    expect(item(optionItems('camera'), 'Depth of field').reason).toBe(UNAVAILABLE_REASON)
    expect(item(optionItems('camera'), 'False colour').reason).toBe(UNAVAILABLE_REASON)
    expect(UNAVAILABLE_REASON).toBe('Not available on this device')
    // Disabled for want of a camera view only: no reason (the layout items are in the same menu).
    useEditorStore.setState({ viewLayout: 'editor', depthOfFieldUnavailable: false, falseColourUnavailable: false })
    expect(item(optionItems('camera'), 'Depth of field').reason).toBeUndefined()
  })
  it('Frame guides is disabled without an active camera', () => {
    expect(item(optionItems('camera'), 'Frame guides').disabled).toBe(true)
    const c = add(createCamera('Camera 1'))
    S().apply((d) => setActiveCamera(d, c.id))
    expect(item(optionItems('camera'), 'Frame guides').disabled).toBe(false)
  })
})

describe('object rings', () => {
  it('a prop and a model: Move, Rotate, Scale, Duplicate, Delete, Drop to floor, Hide, Settings', () => {
    const want = ['Move', 'Rotate', 'Scale', 'Duplicate', 'Delete', 'Drop to floor', 'Hide', 'Settings']
    expect(labels(objectRingItems(createProp('box', 'B'), false))).toEqual(want)
    expect(labels(objectRingItems(createModel('a', 'M'), false))).toEqual(want)
  })
  it('a light: no Scale, no Drop to floor and no Look through', () => {
    const items = objectRingItems(createLight('spot', 'L'), false)
    expect(labels(items)).toEqual(['Move', 'Rotate', 'Aim', 'Duplicate', 'Delete', 'Hide', 'Settings'])
    expect(labels(items)).not.toContain('Look through')
  })
  it('a camera: no Scale, and Look through (marked on the active camera)', () => {
    expect(labels(objectRingItems(createCamera('C'), false))).toEqual(['Move', 'Rotate', 'Aim', 'Duplicate', 'Delete', 'Hide', 'Settings', 'Look through'])
    expect(item(objectRingItems(createCamera('C'), true), 'Look through').on).toBe(true)
    expect(item(objectRingItems(createCamera('C'), false), 'Look through').on).toBe(false)
  })
  it('Aim (M3 Task 4): offered for a free light or camera; never for a sun or a prop', () => {
    expect(item(objectRingItems(createLight('spot', 'L'), false), 'Aim').disabled).toBeFalsy()
    expect(labels(objectRingItems(createLight('sun', 'S'), false))).not.toContain('Aim')
    expect(labels(objectRingItems(createProp('box', 'B'), false))).not.toContain('Aim')
    S().setReadOnly(true)
    expect(item(objectRingItems(createCamera('C'), false), 'Aim').disabled).toBe(true)
  })
  it('an aimed light or camera (aim-lock design): Rotate disabled with its reason, Release aim in place of Aim', () => {
    const aimed = { ...createLight('spot', 'L'), target: { x: 1, y: 1.6, z: 0 } }
    expect(labels(objectRingItems(aimed, false))).toEqual(['Move', 'Rotate', 'Release aim', 'Duplicate', 'Delete', 'Hide', 'Settings'])
    expect(item(objectRingItems(aimed, false), 'Rotate')).toMatchObject({ disabled: true, reason: 'Aimed at its target: drag its target dot in the Plan, or Release aim' })
    expect(AIMED_ROTATE_REASON).toBe('Aimed at its target: drag its target dot in the Plan, or Release aim')
    expect(item(objectRingItems(aimed, false), 'Release aim').disabled).toBeFalsy()
    const camera = { ...createCamera('C'), target: { x: 0, y: 1, z: 0 } }
    expect(item(objectRingItems(camera, false), 'Rotate').disabled).toBe(true)
    expect(labels(objectRingItems(camera, false))).toContain('Release aim')
    S().setReadOnly(true)
    expect(item(objectRingItems(aimed, false), 'Release aim').disabled).toBe(true)
  })
  it('a sun has no Rotate tool (disabled, as in the toolbar)', () => {
    expect(item(objectRingItems(createLight('sun', 'S'), false), 'Rotate').disabled).toBe(true)
    // Saying why, as an aimed light's does (old minor E4).
    expect(item(objectRingItems(createLight('sun', 'S'), false), 'Rotate').reason).toBe('A sun always faces the set: move it to change its angle')
    expect(item(objectRingItems(createLight('spot', 'L'), false), 'Rotate').disabled).toBeFalsy()
  })
  it('in a read-only scene the editing items are disabled', () => {
    S().setReadOnly(true)
    const items = objectRingItems(createProp('box', 'B'), false)
    for (const l of ['Duplicate', 'Delete', 'Drop to floor', 'Hide']) expect(item(items, l).disabled, l).toBe(true)
    for (const l of ['Move', 'Settings']) expect(item(items, l).disabled, l).toBeFalsy()
  })
})

describe('runRingItem: adding', () => {
  it('Box at a floor point: a box standing on the floor at x 1, z 2, selected, in one undo step', () => {
    runRingItem('Box', { floorPoint: { x: 1, y: 0, z: 2 }, nodeId: null })
    const [box] = nodes()
    expect(nodes()).toHaveLength(1)
    expect(box).toMatchObject({ kind: 'prop', shape: 'box', name: 'Box 1' })
    expect(box!.transform.position).toEqual({ x: 1, y: 0.5, z: 2 })
    expect(E().selectedId).toBe(box!.id)
    S().undo()
    expect(nodes()).toHaveLength(0)
    expect(S().canUndo).toBe(false)
  })
  it('without a floor point (the Add button), where the toolbar puts it', () => {
    runRingItem('Cylinder', none)
    expect(nodes()[0]!.transform.position).toEqual({ x: 0, y: 0.5, z: 0 })
  })
  it('a light at a floor point stands 2 m above it; a sun or moon keeps its place in the sky', () => {
    runRingItem('Fresnel spot', { floorPoint: { x: 1, y: 0, z: 2 }, nodeId: null })
    expect(nodes()[0]).toMatchObject({ kind: 'light', name: 'Fresnel spot 1' })
    expect(nodes()[0]!.transform.position).toEqual({ x: 1, y: 2, z: 2 })
    S().load(createEmptyScene('t', 0))
    runRingItem('Sun', none)
    const sky = nodes()[0]!.transform.position
    S().load(createEmptyScene('t', 0))
    runRingItem('Sun', { floorPoint: { x: 1, y: 0, z: 2 }, nodeId: null })
    expect(nodes()[0]!.transform.position).toEqual(sky)
  })
  it('a reference ball rests on the floor at the point', () => {
    runRingItem('Grey ball', { floorPoint: { x: -1, y: 0, z: 3 }, nodeId: null })
    expect(nodes()[0]).toMatchObject({ surface: 'grey18', name: 'Grey ball 1' })
    expect(nodes()[0]!.transform.position).toEqual({ x: -1, y: 0.125, z: 3 })
    runRingItem('Chrome ball', none)
    expect(nodes()[1]).toMatchObject({ surface: 'chrome' })
  })
  // M3 Task 4 (spec 7.6) changed this: a camera from a ring arrives aimed. It is still turned to face what the view orbits around when
  // placed (that is the way it faces when added); on an empty floor its target is then 3 m that way, at 1.6 m, so it looks level.
  it('a camera stands at eye height over the point and arrives aimed: on an empty floor 3 m ahead along the view’s heading, level at 1.6 m (camera-placement rule 1)', () => {
    camera.pose = { position: { x: 4, y: 3, z: 6 }, direction: { x: -0.5, y: -0.4, z: -0.77 }, rotation: { x: 0, y: 0, z: 0, w: 1 }, target: { x: 0, y: 0, z: 0 } }
    runRingItem('Camera', { floorPoint: { x: 1, y: 0, z: 2 }, nodeId: null })
    const c = nodes()[0]!
    expect(c.kind).toBe('camera')
    expect(c.transform.position).toEqual({ x: 1, y: 1.6, z: 2 })
    const flat = Math.hypot(0.5, 0.77)
    const t = c.kind === 'camera' ? c.target! : null
    expect(t!.x).toBeCloseTo(1 - (3 * 0.5) / flat, 9)
    expect(t!.y).toBe(1.6)
    expect(t!.z).toBeCloseTo(2 - (3 * 0.77) / flat, 9)
    const fwd = forwardOf(c.transform.rotation)
    expect(fwd.x).toBeCloseTo(-0.5 / flat, 9)
    expect(fwd.y).toBeCloseTo(0, 9)
    expect(fwd.z).toBeCloseTo(-0.77 / flat, 9)
    expect(S().doc.activeCameraId).toBe(c.id)
  })
  it('a camera from a ring near a box is aimed at the box’s centre at its top (no higher than 1.6 m), in the add’s one undo step', () => {
    obstacles.boxes = [{ kind: 'prop', min: { x: 2, y: 0, z: 1 }, max: { x: 3, y: 1, z: 2 } }]
    runRingItem('Camera', { floorPoint: { x: 1, y: 0, z: 2 }, nodeId: null })
    const c = nodes()[0]!
    expect(c.kind === 'camera' && c.target).toEqual({ x: 2.5, y: 1, z: 1.5 })
    // Its -Z points at the box's top: tilted down from the camera's 1.6 m.
    const p = c.transform.position
    const to = { x: 2.5 - p.x, y: 1 - p.y, z: 1.5 - p.z }
    const len = Math.hypot(to.x, to.y, to.z)
    const fwd = forwardOf(c.transform.rotation)
    expect(fwd.x).toBeCloseTo(to.x / len, 9)
    expect(fwd.y).toBeCloseTo(to.y / len, 9)
    expect(fwd.y).toBeLessThan(0)
    S().undo()
    expect(nodes()).toHaveLength(0)
  })
  it('a light from a ring near a box is aimed at the box’s centre at its top (no higher than 1.6 m), in the add’s one undo step; a sun is not aimed', () => {
    obstacles.boxes = [
      { kind: 'prop', min: { x: 2, y: 0, z: 1 }, max: { x: 3, y: 1, z: 2 } },
      { kind: 'model', min: { x: -9, y: 0, z: -9 }, max: { x: -8, y: 1, z: -8 } },
    ]
    runRingItem('Fresnel spot', { floorPoint: { x: 1, y: 0, z: 2 }, nodeId: null })
    const l = nodes()[0]!
    expect(l.kind === 'light' && l.target).toEqual({ x: 2.5, y: 1, z: 1.5 })
    const fwd = forwardOf(l.transform.rotation)
    const to = { x: 1.5, y: -1, z: -0.5 }
    const len = Math.hypot(to.x, to.y, to.z)
    expect(fwd.x).toBeCloseTo(to.x / len, 9)
    expect(fwd.y).toBeCloseTo(to.y / len, 9)
    S().undo()
    expect(nodes()).toHaveLength(0)
    runRingItem('Sun', none)
    const sun = nodes()[0]!
    expect(sun.kind === 'light' && sun.target).toBeNull()
  })
  it('a light from the Add button (no floor point) on an empty floor aims 3 m ahead of where it stands (north), at 1.6 m', () => {
    runRingItem('Fresnel spot', none)
    const l = nodes()[0]!
    expect(l.kind === 'light' && l.target).toEqual({ x: 0, y: 1.6, z: -3 })
  })
  it('Import model hands the floor point to the import (which opens the file picker)', () => {
    const importModel = vi.fn()
    runRingItem('Import model', { floorPoint: { x: 1, y: 0, z: 2 }, nodeId: null, importModel })
    expect(importModel).toHaveBeenCalledWith({ x: 1, y: 0, z: 2 })
  })
})

describe('runRingItem: views and settings (editor state, no undo step)', () => {
  it('Layout, Lit and Clay view', () => {
    runRingItem('Clay view', none)
    expect(E()).toMatchObject({ viewMode: 'lit', clay: true })
    runRingItem('Layout view', none)
    expect(E()).toMatchObject({ viewMode: 'layout', clay: false })
    runRingItem('Lit view', none)
    expect(E()).toMatchObject({ viewMode: 'lit', clay: false })
    expect(S().canUndo).toBe(false)
  })
  it('Editor, Camera, Split and Inset view; Depth of field and False colour toggle', () => {
    runRingItem('Inset view', none)
    expect(E().viewLayout).toBe('inset')
    runRingItem('Split view', none)
    expect(E().viewLayout).toBe('split')
    runRingItem('Camera view', none)
    expect(E().viewLayout).toBe('camera')
    runRingItem('Editor view', none)
    expect(E().viewLayout).toBe('editor')
    runRingItem('Depth of field', none)
    expect(E().depthOfField).toBe(false)
    runRingItem('False colour', none)
    expect(E().falseColour).toBe(true)
    expect(S().canUndo).toBe(false)
  })
  it('Environment opens the drawer with nothing selected (it then shows the environment); Frame guides without a camera too', () => {
    add({ ...createProp('box', 'B'), id: 'b' })
    E().select('b')
    E().setDrawer('closed')
    runRingItem('Environment', none)
    expect(E()).toMatchObject({ selectedId: null, drawer: 'open' })
    E().select('b')
    runRingItem('Frame guides', none)
    expect(E()).toMatchObject({ selectedId: null, drawer: 'open' })
  })
  it('Look through in Set, Close camera view, Light, then Set again: the editor alone (final review I1)', () => {
    add({ ...createCamera('Camera 1'), id: 'c1' })
    E().setStage('set')
    runRingItem('Look through', { floorPoint: null, nodeId: 'c1' })
    expect(E().viewLayout).toBe('split')
    E().closeCameraView()
    E().setStage('light')
    E().setStage('set')
    expect(E().viewLayout).toBe('editor')
  })
  it('Frame guides selects the camera the view shows, so the view keeps it and the drawer opens on it (final review I2)', () => {
    add({ ...createCamera('Camera 1'), id: 'c1' })
    add({ ...createCamera('Camera 2'), id: 'c2' })
    E().select('c2')
    E().setDrawer('closed')
    runRingItem('Frame guides', none)
    expect(E()).toMatchObject({ selectedId: 'c2', drawer: 'open' })
    // Nothing selected: the view shows the first camera added, and Frame guides opens that one.
    E().select(null)
    runRingItem('Frame guides', none)
    expect(E()).toMatchObject({ selectedId: 'c1', drawer: 'open' })
  })
  it('Snap settings asks for the snap settings (it does not toggle snapping itself)', () => {
    // Snapping is off by default (fine transform): on explicitly, so a toggle would show.
    useEditorStore.setState({ snapEnabled: true })
    const showSnap = vi.fn()
    runRingItem('Snap settings', { ...none, showSnap })
    expect(showSnap).toHaveBeenCalledOnce()
    expect(E().snapEnabled).toBe(true)
  })
  it('Quality asks for the quality settings', () => {
    const showQuality = vi.fn()
    runRingItem('Quality', { ...none, showQuality })
    expect(showQuality).toHaveBeenCalledOnce()
  })
})

describe('runRingItem: on an object', () => {
  const on = (nodeId: string) => ({ floorPoint: null, nodeId })
  it('Move, Rotate and Scale select the object and choose the tool, leaving the drawer as it was', () => {
    add({ ...createProp('box', 'B'), id: 'b' })
    runRingItem('Rotate', on('b'))
    expect(E()).toMatchObject({ selectedId: 'b', gizmoMode: 'rotate', drawer: 'closed' })
    runRingItem('Scale', on('b'))
    expect(E().gizmoMode).toBe('scale')
    runRingItem('Move', on('b'))
    expect(E().gizmoMode).toBe('translate')
  })
  it('in the plan (no gizmo there) Move and Rotate select the object for its direct drag and rotate handle, the tool untouched; Scale opens its drawer', () => {
    add({ ...createProp('box', 'B'), id: 'b' })
    useEditorStore.setState({ editorProjection: 'plan', gizmoMode: 'translate' })
    runRingItem('Rotate', on('b'))
    expect(E()).toMatchObject({ selectedId: 'b', gizmoMode: 'translate', drawer: 'closed', editorProjection: 'plan' })
    useEditorStore.setState({ selectedId: null })
    runRingItem('Move', on('b'))
    expect(E()).toMatchObject({ selectedId: 'b', gizmoMode: 'translate', drawer: 'closed', editorProjection: 'plan' })
    runRingItem('Scale', on('b'))
    expect(E()).toMatchObject({ selectedId: 'b', gizmoMode: 'scale', drawer: 'open', editorProjection: 'plan' })
  })
  it('Duplicate adds a copy and selects it, in one undo step', () => {
    add({ ...createProp('box', 'B'), id: 'b' })
    runRingItem('Duplicate', on('b'))
    expect(nodes()).toHaveLength(2)
    expect(E().selectedId).not.toBe('b')
    expect(Object.hasOwn(S().doc.nodes, E().selectedId!)).toBe(true)
    S().undo()
    expect(nodes()).toHaveLength(1)
    expect(S().canUndo).toBe(false)
  })
  it('Delete removes it, in one undo step', () => {
    add({ ...createProp('box', 'B'), id: 'b' })
    runRingItem('Delete', on('b'))
    expect(nodes()).toHaveLength(0)
    S().undo()
    expect(nodes()).toHaveLength(1)
    expect(S().canUndo).toBe(false)
  })
  it('Hide hides it, in one undo step', () => {
    add({ ...createProp('box', 'B'), id: 'b' })
    runRingItem('Hide', on('b'))
    expect(S().doc.nodes.b!.visible).toBe(false)
    S().undo()
    expect(S().doc.nodes.b!.visible).toBe(true)
    expect(S().canUndo).toBe(false)
  })
  it('Settings selects it and opens the drawer', () => {
    add({ ...createProp('box', 'B'), id: 'b' })
    runRingItem('Settings', on('b'))
    expect(E()).toMatchObject({ selectedId: 'b', drawer: 'open' })
  })
  it('Look through makes the camera active and shows the camera view', () => {
    add({ ...createCamera('C'), id: 'c' })
    runRingItem('Look through', on('c'))
    expect(S().doc.activeCameraId).toBe('c')
    expect(E().viewLayout).toBe('split')
  })
  // M3 Task 6: the stage screen's camera view shows the selected camera (owner C1-11), so the camera looked through is selected too.
  it('Look through selects the camera (without opening the drawer), so the camera view shows it', () => {
    add({ ...createCamera('C1'), id: 'c1' })
    add({ ...createCamera('C2'), id: 'c2' })
    runRingItem('Look through', on('c2'))
    expect(E()).toMatchObject({ selectedId: 'c2', drawer: 'closed' })
    expect(S().doc.activeCameraId).toBe('c2')
  })
  it('does nothing for a node that is gone', () => {
    expect(() => runRingItem('Delete', on('nope'))).not.toThrow()
    expect(S().canUndo).toBe(false)
  })
})

describe('at most four cameras', () => {
  const four = () => {
    for (let i = 0; i < 4; i++) S().apply((d) => addNode(d, { ...createCamera(`Camera ${i + 1}`), id: `c${i}` }))
  }
  it('with four cameras the Camera stage’s "Camera" item is disabled, with the reason', () => {
    for (let i = 0; i < 3; i++) S().apply((d) => addNode(d, { ...createCamera(`Camera ${i + 1}`), id: `c${i}` }))
    expect(item(addRingItems('camera'), 'Camera').disabled).toBeFalsy()
    S().apply((d) => addNode(d, { ...createCamera('Camera 4'), id: 'c3' }))
    expect(addRingItems('camera')[0]).toMatchObject({ label: 'Camera', disabled: true, reason: 'At most 4 cameras' })
  })
  it('a camera’s object ring offers no Duplicate then; a prop’s still does', () => {
    four()
    const box = add({ ...createProp('box', 'B'), id: 'b' })
    expect(objectRingItems(S().doc.nodes.c0!, false).find((i) => i.label === 'Duplicate')).toMatchObject({ disabled: true, reason: 'At most 4 cameras' })
    expect(objectRingItems(box, false).find((i) => i.label === 'Duplicate')!.disabled).toBeFalsy()
  })
  it('the ring items do nothing at the limit (the actions refuse)', () => {
    four()
    S().load(S().doc)
    runRingItem('Camera', none)
    runRingItem('Duplicate', { floorPoint: null, nodeId: 'c0' })
    expect(nodes().filter((n) => n.kind === 'camera')).toHaveLength(4)
    expect(S().canUndo).toBe(false)
  })
})

describe('runRingItem: Release aim (aim-lock design, rules 5 and 9)', () => {
  it('frees an aimed light keeping its rotation, in one undo step, and says so with an Undo', () => {
    const l = add({ ...createLight('spot', 'Fresnel spot 1') })
    S().apply((d) => setTarget(d, null, l.id, { x: 2, y: 1, z: -2 }))
    S().load(S().doc)
    const rotation = (S().doc.nodes[l.id] as PlacedNode).transform.rotation
    runRingItem('Release aim', { floorPoint: null, nodeId: l.id })
    const n = S().doc.nodes[l.id] as PlacedNode
    expect(n.kind === 'light' && n.target).toBeNull()
    expect(n.transform.rotation).toEqual(rotation)
    expect(E().notice).toMatchObject({ text: 'Fresnel spot 1 is no longer aimed', undo: true })
    S().undo()
    expect(S().doc.nodes[l.id]).toMatchObject({ target: { x: 2, y: 1, z: -2 } })
    expect(S().canUndo).toBe(false)
  })
  it('does nothing (no undo step, no notice) on a free light or in a read-only scene', () => {
    const l = add({ ...createLight('spot', 'L') })
    S().load(S().doc)
    runRingItem('Release aim', { floorPoint: null, nodeId: l.id })
    expect(S().canUndo).toBe(false)
    expect(E().notice).toBeNull()
    S().apply((d) => setTarget(d, null, l.id, { x: 2, y: 1, z: -2 }))
    S().load(S().doc)
    S().setReadOnly(true)
    releaseAim(l.id)
    expect(S().doc.nodes[l.id]).toMatchObject({ target: { x: 2, y: 1, z: -2 } })
    expect(E().notice).toBeNull()
  })
})

describe('runRingItem: Aim (M3 Task 4)', () => {
  it('gives a free light a target 3 m ahead at its own height (it turns level), in one undo step', () => {
    const l = add({ ...createLight('spot', 'L'), transform: { position: { x: 1, y: 2.5, z: 0 }, rotation: { x: 0, y: Math.sin(-Math.PI / 4), z: 0, w: Math.cos(-Math.PI / 4) }, scale: { x: 1, y: 1, z: 1 } } })
    runRingItem('Aim', { floorPoint: null, nodeId: l.id })
    const n = S().doc.nodes[l.id] as PlacedNode
    // Facing east (yaw -90 degrees): 3 m east.
    const t = n.kind === 'light' ? n.target! : null
    expect(t!.x).toBeCloseTo(4, 9)
    expect(t!.y).toBe(2.5)
    expect(t!.z).toBeCloseTo(0, 9)
    expect(forwardOf(n.transform.rotation).x).toBeCloseTo(1, 9)
    S().undo()
    expect(S().doc.nodes[l.id]).toMatchObject({ target: null })
    expect(S().canUndo).toBe(false)
  })
  it('keeps a steep light’s direction: a target 3 m ahead below the floor is brought in along the same line (final review I2)', () => {
    // At 2 m, pointing 60 degrees down: 3 m ahead would be under the floor.
    const q = { x: Math.sin(-Math.PI / 6), y: 0, z: 0, w: Math.cos(-Math.PI / 6) }
    const l = add({ ...createLight('spot', 'L'), transform: { position: { x: 0, y: 2, z: 0 }, rotation: q, scale: { x: 1, y: 1, z: 1 } } })
    const before = forwardOf(q)
    runRingItem('Aim', { floorPoint: null, nodeId: l.id })
    const n = S().doc.nodes[l.id] as PlacedNode
    expect(n.kind === 'light' && n.target!.y).toBeGreaterThanOrEqual(0)
    const after = forwardOf(n.transform.rotation)
    expect(after.x).toBeCloseTo(before.x, 9)
    expect(after.y).toBeCloseTo(before.y, 9)
    expect(after.z).toBeCloseTo(before.z, 9)
  })
  it('does nothing to an aimed light or a sun', () => {
    const l = add({ ...createLight('spot', 'L') })
    S().apply((d) => setTarget(d, null, l.id, { x: 1, y: 1, z: 1 }))
    S().load(S().doc)
    runRingItem('Aim', { floorPoint: null, nodeId: l.id })
    expect(S().canUndo).toBe(false)
    const sun = add({ ...createLight('sun', 'S') })
    runRingItem('Aim', { floorPoint: null, nodeId: sun.id })
    expect(S().canUndo).toBe(false)
  })
})

describe('walls (M3 Task 5)', () => {
  it('"Wall" in the Set ring starts wall mode in the plan, from 3D too; disabled in a read-only scene', () => {
    expect(E().editorProjection).toBe('perspective')
    runRingItem('Wall', none)
    expect(E().wallMode).toBe(true)
    expect(E().editorProjection).toBe('plan')
    expect(nodes()).toHaveLength(0)
    S().setReadOnly(true)
    expect(item(addRingItems('set'), 'Wall').disabled).toBe(true)
  })

  it('a wall’s object ring has Move, Duplicate, Delete, Hide and Settings: no Rotate, Scale, Aim or Drop to floor', () => {
    const w = createWall({ x: 0, z: 0 }, { x: 3, z: 0 }, 'Wall 1')!
    expect(labels(objectRingItems(w, false))).toEqual(['Move', 'Duplicate', 'Delete', 'Hide', 'Settings'])
  })

  it('Move on a wall selects it (in 3D the move handle, in the plan its corners and middle)', () => {
    const w = add({ ...createWall({ x: 0, z: 0 }, { x: 3, z: 0 }, 'Wall 1')!, id: 'w' })
    runRingItem('Move', { floorPoint: null, nodeId: w.id })
    expect(E().selectedId).toBe('w')
    expect(E().gizmoMode).toBe('translate')
  })

  it('a light added from a ring beside a wall is aimed at the nearest object that is not a wall', () => {
    obstacles.boxes = [
      { kind: 'wall', min: { x: 0, y: 0, z: 2.95 }, max: { x: 4, y: 2.5, z: 3.05 } },
      { kind: 'prop', min: { x: 5, y: 0, z: 5 }, max: { x: 6, y: 1, z: 6 } },
    ]
    runRingItem('Fresnel spot', { floorPoint: { x: 1, y: 0, z: 2 }, nodeId: null })
    const l = nodes()[0]!
    expect(l.kind === 'light' && l.target).toEqual({ x: 5.5, y: 1, z: 5.5 })
  })
})

describe('bounce boards and flags (M3 Task 5c)', () => {
  it('a board: Move, Rotate, Aim, Duplicate, Delete, Hide, Settings (no Scale, no Drop to floor); once aimed, Release aim and no Rotate', () => {
    expect(labels(objectRingItems(createBoard('B'), false))).toEqual(['Move', 'Rotate', 'Aim', 'Duplicate', 'Delete', 'Hide', 'Settings'])
    const aimed = objectRingItems({ ...createBoard('B'), target: { x: 1, y: 1.6, z: 0 } }, false)
    expect(labels(aimed)).toEqual(['Move', 'Rotate', 'Release aim', 'Duplicate', 'Delete', 'Hide', 'Settings'])
    expect(item(aimed, 'Rotate').disabled).toBe(true)
  })
  it('“Bounce board” at a floor point: a white 4x4 board standing over it, aimed at the nearest object’s top, selected, in one undo step', () => {
    obstacles.boxes = [{ kind: 'prop', min: { x: 2, y: 0, z: 1 }, max: { x: 3, y: 1, z: 2 } }]
    runRingItem('Bounce board', { floorPoint: { x: 1, y: 0, z: 2 }, nodeId: null })
    const b = nodes()[0]!
    expect(b).toMatchObject({ kind: 'board', name: 'Bounce board 1', surface: 'white', size: '4x4' })
    expect(b.transform.position).toEqual({ x: 1, y: 1.3, z: 2 })
    expect(b.kind === 'board' && b.target).toEqual({ x: 2.5, y: 1, z: 1.5 })
    expect(E().selectedId).toBe(b.id)
    S().undo()
    expect(nodes()).toHaveLength(0)
  })
  it('“Flag” adds a black board named Flag 1; read-only scenes disable both', () => {
    runRingItem('Flag', none)
    expect(nodes()[0]).toMatchObject({ kind: 'board', name: 'Flag 1', surface: 'black' })
    S().setReadOnly(true)
    const light = addRingItems('light')
    expect(item(light, 'Bounce board').disabled).toBe(true)
    expect(item(light, 'Flag').disabled).toBe(true)
  })
})

describe('diffusion frames (M3 Task 5c-2)', () => {
  it('“Diffusion frame” at a floor point: a full-grid 4x4 frame over it, aimed at the nearest object, selected, in one undo step', () => {
    obstacles.boxes = [{ kind: 'prop', min: { x: 2, y: 0, z: 1 }, max: { x: 3, y: 1, z: 2 } }]
    runRingItem('Diffusion frame', { floorPoint: { x: 1, y: 0, z: 2 }, nodeId: null })
    const f = nodes()[0]!
    expect(f).toMatchObject({ kind: 'frame', name: 'Diffusion frame 1', material: 'full', size: '4x4' })
    expect(f.transform.position).toEqual({ x: 1, y: 1.3, z: 2 })
    expect(f.kind === 'frame' && f.target).toEqual({ x: 2.5, y: 1, z: 1.5 })
    expect(E().selectedId).toBe(f.id)
    S().undo()
    expect(nodes()).toHaveLength(0)
  })
  it('a frame’s object ring is a board’s: no Scale, no Drop to floor, Aim', () => {
    expect(labels(objectRingItems(createFrame('F'), false))).toEqual(['Move', 'Rotate', 'Aim', 'Duplicate', 'Delete', 'Hide', 'Settings'])
  })
})

describe('"Add here" on an object’s ring (hit-areas design, rule 2)', () => {
  const at = { x: 1, y: 0, z: 2 }
  it('ends a hold’s object ring; disabled only read-only; not offered elsewhere', () => {
    const box = createProp('box', 'B')
    expect(labels(objectRingItems(box, false, { floorPoint: at })).at(-1)).toBe('Add here')
    expect(item(objectRingItems(box, false, { floorPoint: at }), 'Add here').disabled).toBeFalsy()
    // With no floor point it adds under the object (A1), so only a read-only scene disables it.
    expect(item(objectRingItems(box, false, { floorPoint: null }), 'Add here').disabled).toBeFalsy()
    expect(item(objectRingItems(createWall({ x: 0, z: 0 }, { x: 3, z: 0 }, 'W')!, false, { floorPoint: at }), 'Add here')).toBeDefined()
    expect(labels(objectRingItems(box, false))).not.toContain('Add here')
    S().setReadOnly(true)
    expect(item(objectRingItems(box, false, { floorPoint: at }), 'Add here').disabled).toBe(true)
    S().setReadOnly(false)
  })

  it('opens the stage’s add ring at the same place, adding at the floor point held', () => {
    const p = createProp('box', 'P')
    S().apply((d) => addNode(d, { ...p, id: 'p', transform: { ...p.transform, position: { x: 0.5, y: 0.5, z: 1.5 } } }))
    runRingItem('Add here', { floorPoint: at, nodeId: 'p', at: { x: 300, y: 200 } })
    expect(E().ring).toMatchObject({ kind: 'add', at: { x: 300, y: 200 }, nodeId: null, floorPoint: at })
    runRingItem('Box', { floorPoint: E().ring!.floorPoint, nodeId: null })
    const added = nodes().find((n) => n.name === 'Box 1')!
    expect(added.transform.position.x).toBeCloseTo(1, 6)
    expect(added.transform.position.z).toBeCloseTo(2, 6)
  })

  it('adds within 2 m of the floor under the object held: a far floor point is drawn in along the line, none is under the object (A1)', () => {
    const box = createProp('box', 'Held')
    const id = 'held'
    S().apply((d) => addNode(d, { ...box, id, transform: { ...box.transform, position: { x: 1, y: 2.4, z: 1 } } }))
    // 10 m beyond along +z: drawn in to 2 m from (1, 0, 1).
    runRingItem('Add here', { floorPoint: { x: 1, y: 0, z: 11 }, nodeId: id, at: { x: 10, y: 10 } })
    expect(E().ring!.floorPoint!.x).toBeCloseTo(1, 6)
    expect(E().ring!.floorPoint!.z).toBeCloseTo(3, 6)
    expect(ADD_HERE_REACH_M).toBe(2)
    // Within reach: kept.
    runRingItem('Add here', { floorPoint: { x: 2, y: 0, z: 1.5 }, nodeId: id, at: { x: 10, y: 10 } })
    expect(E().ring!.floorPoint).toEqual({ x: 2, y: 0, z: 1.5 })
    // No floor met: under the object.
    runRingItem('Add here', { floorPoint: null, nodeId: id, at: { x: 10, y: 10 } })
    expect(E().ring!.floorPoint).toEqual({ x: 1, y: 0, z: 1 })
  })

  it('on a wall the reach is from the nearest point of the wall, not its middle; in the plan the point held is kept; a held object gone does nothing (A1 review)', () => {
    const wall = createWall({ x: -5, z: 0 }, { x: 5, z: 0 }, 'W')!
    S().apply((d) => addNode(d, wall))
    // Held near the east end, the floor met 1.5 m beyond it: within reach of the wall's nearest point (4.8, 0), so kept.
    runRingItem('Add here', { floorPoint: { x: 4.8, y: 0, z: 1.5 }, nodeId: wall.id, at: { x: 10, y: 10 } })
    expect(E().ring!.floorPoint).toEqual({ x: 4.8, y: 0, z: 1.5 })
    // 6 m beyond the wall: drawn in to 2 m from it, still opposite where it was held.
    runRingItem('Add here', { floorPoint: { x: 4.8, y: 0, z: 6 }, nodeId: wall.id, at: { x: 10, y: 10 } })
    expect(E().ring!.floorPoint!.x).toBeCloseTo(4.8, 6)
    expect(E().ring!.floorPoint!.z).toBeCloseTo(2, 6)
    // In the plan the floor point is under the finger: kept, however far from the object's middle.
    const box = createProp('box', 'Far')
    S().apply((d) => addNode(d, { ...box, id: 'far' }))
    useEditorStore.setState({ editorProjection: 'plan' })
    runRingItem('Add here', { floorPoint: { x: 0, y: 0, z: 9 }, nodeId: 'far', at: { x: 10, y: 10 } })
    expect(E().ring!.floorPoint).toEqual({ x: 0, y: 0, z: 9 })
    // The object held was deleted meanwhile: nothing happens, nothing throws.
    E().closeRing()
    expect(() => runRingItem('Add here', { floorPoint: { x: 0, y: 0, z: 1 }, nodeId: 'gone', at: { x: 10, y: 10 } })).not.toThrow()
    expect(E().ring).toBeNull()
  })
})
