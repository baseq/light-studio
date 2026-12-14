import { LIGHT_PRESETS } from '../../core/light/presets'
import { viewCameraOf } from '../../core/view/viewCamera'
import { resolveNode } from '../../core/scene/resolve'
import { transformOf } from '../../core/scene/walls'
import { parentToWorld } from '../../core/scene/world'
import { CAMERA_LIMIT_REASON, canAddCamera, canDuplicate } from '../../core/scene/cameraLimit'
import { hasTarget, isAimable, setVisible } from '../../core/scene/edit'
import type { PropShape, SceneNode, Vec3 } from '../../core/schema/types'
import { useDocumentStore } from '../../store/documentStore'
import { useEditorStore, type GizmoMode, type Stage, type ViewLayout } from '../../store/editorStore'
import { activeShot } from '../../store/resolvedNode'
import { addBoard, addCamera, addFrame, addLight, addProp, addReferenceSphere, aimAhead, deleteSelected, dropSelectedToFloor, duplicateSelected, lookThrough, REFERENCE_LABELS, releaseAim, SHAPE_LABELS } from '../actions'
import { AIMED_ROTATE_REASON } from '../aimLock'
import type { RingItem } from '../ring/ringLayout'

/** Why the Camera stage's Add button adds nothing in a read-only scene (the banner says why the scene is read-only). */
export const READ_ONLY_REASON = 'This scene is read-only'

/** Why a sun has no Rotate tool (old minor E4): it shines from where it is toward the set. */
export const SUN_ROTATE_REASON = 'A sun always faces the set: move it to change its angle'

const doc = () => useDocumentStore.getState()
const editor = () => useEditorStore.getState()

/** An item whose id is its label: the labels are today's control names, unique within a ring. */
const item = (label: string, extra: Omit<RingItem, 'id' | 'label'> = {}): RingItem => ({ id: label, label, ...extra })

const SHAPES = Object.entries(SHAPE_LABELS) as [PropShape, string][]
const BALLS = [
  ['grey18', REFERENCE_LABELS.grey18],
  ['chrome', REFERENCE_LABELS.chrome],
] as const
/** The Light ring's lights in the order of the spec's table (7.2): sun, moon, Fresnel, monolight, soft box, LED panel, practical. */
const LIGHT_ORDER = ['sun', 'moon', 'fresnel', 'monolight', 'softbox', 'led-panel', 'practical']
const LIGHTS = LIGHT_ORDER.map((id) => LIGHT_PRESETS.find((p) => p.id === id)!)
/** The Light ring's light modifiers, after the lights: a bounce board (white) and a flag (black). */
const MODIFIERS = [
  ['white', 'Bounce board'],
  ['black', 'Flag'],
] as const
const VIEW_LAYOUTS: [ViewLayout, string][] = [
  ['editor', 'Editor view'],
  ['camera', 'Camera view'],
  ['split', 'Split view'],
  // The Camera stage's own layout (M3 Task 6): the camera view large, the editor in a corner (Swap views exchanges them).
  ['inset', 'Inset view'],
]
const GIZMO: Record<string, GizmoMode> = { Move: 'translate', Rotate: 'rotate', Scale: 'scale' }

/**
 * The add ring of a stage (press and hold on empty space, or the Add button), in the order of the spec's table (7.2): only what adds to the
 * scene (rings-add-only design, rule 1). Every item is disabled in a read-only scene; "Import model" also without `canImport` (no storage
 * yet); "Camera" at the camera limit, with the reason.
 */
export function addRingItems(stage: Stage, { canImport = false }: { canImport?: boolean } = {}): RingItem[] {
  const readOnly = doc().readOnly
  if (stage === 'set')
    return [
      ...SHAPES.map(([, label]) => item(label, { disabled: readOnly })),
      item('Wall', { disabled: readOnly }),
      item('Import model', { disabled: readOnly || !canImport }),
      ...BALLS.map(([, label]) => item(label, { disabled: readOnly })),
    ]
  if (stage === 'light')
    return [
      ...LIGHTS.map((p) => item(p.label, { disabled: readOnly })),
      // Light modifiers (M3 Task 5c): a white bounce board, a black flag and a diffusion frame.
      ...MODIFIERS.map(([, label]) => item(label, { disabled: readOnly })),
      item('Diffusion frame', { disabled: readOnly }),
    ]
  // The Camera stage's Add button adds this one item at once and shows its reason when it cannot: a read-only scene says so too, rather
  // than nothing happening (old minor D5).
  if (readOnly) return [item('Camera', { disabled: true, reason: READ_ONLY_REASON })]
  return [item('Camera', canAddCamera(doc().doc) ? { disabled: false } : { disabled: true, reason: CAMERA_LIMIT_REASON })]
}

/**
 * The Options menu of a stage (the top bar's Options button: rings-add-only design, rule 2): the stage's view settings, which show whether
 * they are on, and "Snap settings" (Set and Light), which opens the snap settings. Picked through `runRingItem`, as the ring's items are.
 */
export function optionItems(stage: Stage): RingItem[] {
  const e = editor()
  if (stage === 'set') return [item('Snap settings')]
  if (stage === 'light')
    return [
      item('Layout view', { on: e.viewMode === 'layout' }),
      item('Lit view', { on: e.viewMode === 'lit' && !e.clay }),
      item('Clay view', { on: e.viewMode === 'lit' && e.clay }),
      item('Environment'),
      item('Snap settings'),
    ]
  // The camera view's settings do nothing without a camera view, or on a device that cannot do them (which they then say).
  const noCameraView = e.viewLayout === 'editor'
  const unavailable = (cannot: boolean, on: boolean): Omit<RingItem, 'id' | 'label'> => (cannot ? { on, disabled: true, reason: UNAVAILABLE_REASON } : { on, disabled: noCameraView })
  return [
    ...VIEW_LAYOUTS.map(([l, label]) => item(label, { on: e.viewLayout === l })),
    item('Depth of field', unavailable(e.depthOfFieldUnavailable, e.depthOfField)),
    item('False colour', unavailable(e.falseColourUnavailable, e.falseColour)),
    item('Frame guides', { disabled: doc().doc.activeCameraId === null }),
    item('Quality'),
  ]
}

/** Why Depth of field or False colour is disabled on a device that cannot do them. */
export const UNAVAILABLE_REASON = 'Not available on this device'

/** Why Rotate is disabled for an aimed light or camera (src/ui/aimLock.ts). */
export { AIMED_ROTATE_REASON }

/**
 * The object ring of a node (press and hold on it): Move, Rotate, Aim, Scale, Duplicate, Delete, Drop to floor, Hide, Settings: no Scale for lights and cameras, no Rotate for a sun (disabled), Aim for lights and cameras but not a
 * sun (disabled while aimed already), Drop to floor for props and models only, and Look through for cameras (marked on the active camera).
 * Editing items are disabled in a read-only scene. `node` is the node as seen in the active shot. A wall (M3 Task 5) is shaped by its corners
 * and stands on the floor: Move, Duplicate, Delete, Hide and Settings only.
 *
 * Given `hold` (the ring a hold opened), it ends with "Add here", which opens the stage's add ring at the same place (hit-areas design, rule
 * 2): disabled only in a read-only scene (it adds near the object held, `addHerePoint`).
 */
export function objectRingItems(node: SceneNode, isActiveCamera: boolean, hold?: { floorPoint: Vec3 | null }): RingItem[] {
  const readOnly = doc().readOnly
  const addHere = hold ? [item('Add here', { disabled: readOnly })] : []
  if (node.kind === 'wall')
    return [
      item('Move'),
      item('Duplicate', { disabled: readOnly }),
      item('Delete', { disabled: readOnly }),
      item('Hide', { disabled: readOnly || !node.visible }),
      item('Settings'),
      ...addHere,
    ]
  // A board or frame (M3 Task 5c) has a standard size, not a scale; it is aimed like a light.
  const sized = node.kind === 'prop' || node.kind === 'model'
  const sun = node.kind === 'light' && node.lightType === 'sun'
  const aimable = isAimable(node)
  const aimed = hasTarget(node) && node.target !== null
  return [
    item('Move'),
    item('Rotate', aimed ? { disabled: true, reason: AIMED_ROTATE_REASON } : sun ? { disabled: true, reason: SUN_ROTATE_REASON } : { disabled: false }),
    ...(aimable ? [aimed ? item('Release aim', { disabled: readOnly }) : item('Aim', { disabled: readOnly })] : []),
    ...(sized ? [item('Scale')] : []),
    item('Duplicate', canDuplicate(doc().doc, node.id) ? { disabled: readOnly } : { disabled: true, reason: CAMERA_LIMIT_REASON }),
    item('Delete', { disabled: readOnly }),
    ...(node.kind === 'prop' || node.kind === 'model' ? [item('Drop to floor', { disabled: readOnly })] : []),
    item('Hide', { disabled: readOnly || !node.visible }),
    item('Settings'),
    ...(node.kind === 'camera' ? [item('Look through', { on: isActiveCamera })] : []),
    ...addHere,
  ]
}

/** How far from the floor under the object held "Add here" may add, in metres on the floor (deferred-minors A1). */
export const ADD_HERE_REACH_M = 2

/** The held object's span on the floor (world): a wall's run from end to end, else the point under its origin (both ends the same). */
function heldFloorSpan(node: SceneNode): { a: { x: number; z: number }; b: { x: number; z: number } } {
  if (node.kind === 'wall') return { a: node.start, b: node.end }
  const p = parentToWorld(doc().doc, activeShot(), node.parentId, transformOf(node).position)
  return { a: { x: p.x, z: p.z }, b: { x: p.x, z: p.z } }
}

/**
 * Where "Add here" adds in 3D: the floor point held when within `ADD_HERE_REACH_M` of the held object's span on the floor (its nearest
 * point: a wall's run, else the point under it), else the point that far from it towards the point held; with no floor point, the span's
 * middle.
 */
export function addHerePoint(span: { a: { x: number; z: number }; b: { x: number; z: number } }, floorPoint: Vec3 | null): Vec3 {
  const { a, b } = span
  if (!floorPoint) return { x: (a.x + b.x) / 2, y: 0, z: (a.z + b.z) / 2 }
  const ux = b.x - a.x
  const uz = b.z - a.z
  const len2 = ux * ux + uz * uz
  const t = len2 === 0 ? 0 : Math.min(1, Math.max(0, ((floorPoint.x - a.x) * ux + (floorPoint.z - a.z) * uz) / len2))
  const under = { x: a.x + t * ux, z: a.z + t * uz }
  const dx = floorPoint.x - under.x
  const dz = floorPoint.z - under.z
  const d = Math.hypot(dx, dz)
  if (d <= ADD_HERE_REACH_M) return floorPoint
  return { x: under.x + (dx / d) * ADD_HERE_REACH_M, y: floorPoint.y, z: under.z + (dz / d) * ADD_HERE_REACH_M }
}

/** What a ring item acts on, and the screen's part of the actions that need it (a file picker, a settings sheet). */
export type RingContext = {
  /** Where the press met the floor, when a hold opened the ring there (null from the Add button: then today's placement). */
  floorPoint: Vec3 | null
  /** The node an object ring was opened on. */
  nodeId: string | null
  /** The page point the ring was opened at ("Add here" opens the add ring there). */
  at?: { x: number; y: number }
  /** Opens the model file picker; the model goes to the floor point when there is one. */
  importModel?: (at: Vec3 | null) => void
  /** Shows the rendering quality settings. */
  showQuality?: () => void
  /** Shows the snap settings (Snap, Move step, Rotate step). */
  showSnap?: () => void
}

/** Selects the node without opening the drawer (or closing it): for the tools, which want the scene in view. */
const selectOnly = (id: string) => useEditorStore.setState({ selectedId: id })

/**
 * Runs the ring item `id` (its label): today's actions, with an add placed at `ctx.floorPoint` when known, and each change to the scene
 * one undo step. Object items act on `ctx.nodeId` (selecting it where the action works on the selection) and do nothing once it is gone.
 * Move, Rotate and Scale choose the gizmo's mode in 3D; in the plan Move and Rotate only select (see above).
 */
export function runRingItem(id: string, ctx: RingContext): void {
  if (id === 'Add here') {
    if (!ctx.nodeId || !ctx.at || !Object.hasOwn(doc().doc.nodes, ctx.nodeId)) return
    const held = resolveNode(doc().doc, activeShot(), ctx.nodeId)
    // In the plan the floor point is under the finger: kept. In 3D it is where the ray met the floor beyond the object: drawn in.
    const inPlan = editor().editorProjection === 'plan'
    const floorPoint = inPlan && ctx.floorPoint ? ctx.floorPoint : addHerePoint(heldFloorSpan(held), ctx.floorPoint)
    editor().openRing({ kind: 'add', at: ctx.at, nodeId: null, floorPoint, pointerId: null })
    return
  }
  const at = ctx.floorPoint ?? undefined
  const shape = SHAPES.find(([, label]) => label === id)
  if (shape) return addProp(shape[0], at)
  const ball = BALLS.find(([, label]) => label === id)
  if (ball) return addReferenceSphere(ball[0], at)
  const light = LIGHTS.find((p) => p.label === id)
  // Lights and cameras added from a ring arrive aimed (spec 7.6).
  if (light) return addLight(light.id, at, { aimed: true })
  const modifier = MODIFIERS.find(([, label]) => label === id)
  if (modifier) return addBoard(modifier[0], at)
  const layout = VIEW_LAYOUTS.find(([, label]) => label === id)
  if (layout) return editor().setViewLayout(layout[0])
  const e = editor()
  switch (id) {
    case 'Import model':
      return ctx.importModel?.(ctx.floorPoint)
    case 'Wall':
      // Wall mode: walls are drawn in the plan (WallTool), which this shows.
      if (doc().readOnly) return
      return e.setWallMode(true)
    case 'Camera':
      return addCamera(at, { aimed: true })
    case 'Diffusion frame':
      return addFrame(at)
    case 'Layout view':
      e.setViewMode('layout')
      return e.setClay(false)
    case 'Lit view':
      e.setViewMode('lit')
      return e.setClay(false)
    case 'Clay view':
      e.setViewMode('lit')
      return e.setClay(true)
    case 'Depth of field':
      return e.setDepthOfField(!e.depthOfField)
    case 'False colour':
      return e.setFalseColour(!e.falseColour)
    // With nothing selected the drawer shows the environment in the Light stage.
    case 'Environment':
      e.select(null)
      return e.setDrawer('open')
    // The camera the view shows now is selected (which opens the drawer on it), so the guide set is the one on screen and the view keeps
    // that camera (a deselect would turn the view to the first camera added, owner C1-11). Without a camera: the drawer, with nothing selected.
    case 'Frame guides': {
      const shown = viewCameraOf(doc().doc, activeShot(), e.selectedId)
      if (shown !== null) return e.select(shown)
      e.select(null)
      return e.setDrawer('open')
    }
    case 'Quality':
      return ctx.showQuality?.()
    case 'Snap settings':
      return ctx.showSnap?.()
  }
  const nodeId = ctx.nodeId
  if (nodeId === null || !Object.hasOwn(doc().doc.nodes, nodeId)) return
  const mode = GIZMO[id]
  if (mode && e.editorProjection === 'plan') {
    // The plan shows no gizmo: an object is moved by dragging it and turned by its rotate handle, which show once it is selected. Scale has
    // no plan tool: the drawer (its scale fields) opens, and the gizmo is in scale mode back in 3D.
    if (mode !== 'scale') return selectOnly(nodeId)
    e.select(nodeId)
    return e.setGizmoMode(mode)
  }
  if (mode) {
    selectOnly(nodeId)
    return e.setGizmoMode(mode)
  }
  switch (id) {
    case 'Duplicate':
      selectOnly(nodeId)
      return duplicateSelected()
    case 'Delete':
      selectOnly(nodeId)
      return deleteSelected()
    case 'Drop to floor':
      selectOnly(nodeId)
      return dropSelectedToFloor(transformOf(resolveNode(doc().doc, activeShot(), nodeId)))
    case 'Hide':
      if (doc().readOnly) return
      return doc().apply((d) => setVisible(d, activeShot(), nodeId, false))
    case 'Settings':
      return e.select(nodeId)
    case 'Look through':
      // The stage screen's camera view shows the selected camera (owner C1-11): the camera looked through is selected, so it is the one shown.
      if (!doc().readOnly) selectOnly(nodeId)
      return lookThrough(nodeId)
    case 'Aim':
      return aimAhead(nodeId)
    case 'Release aim':
      return releaseAim(nodeId)
  }
}
