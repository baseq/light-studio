import { addNode, duplicateNode, hasTarget, isAimable, removeNode, setActiveCamera, setBounce, setEnvironment, setTarget, setTransform, updateNode } from '../core/scene/edit'
import type { BoardSurface } from '../core/scene/modifiers'
import { DEFAULT_TARGET_AHEAD_M, defaultTarget, focusDistanceToTarget, forwardOf, targetAhead, yawOfRotation } from '../core/scene/aim'
import { boundsInParent, reachInBounds } from '../core/scene/bounds'
import { LIGHT_PRESETS } from '../core/light/presets'
import { aimAtTarget, cameraAroundSubject, clearOfBoxes, floorPointInView, freeCameraPosition, NEW_CAMERA_HEIGHT_M } from '../core/scene/placement'
import { sunPositionFor } from '../core/light/sunAngles'
import { evForAverageLuminance } from '../core/optics/exposure'
import { createBoard, createCamera, createFrame, createLight, createProp, createWall, newId } from '../core/schema/factory'
import { resolveNode } from '../core/scene/resolve'
import { parentToWorld } from '../core/scene/world'
import { transformOf } from '../core/scene/walls'
import { canAddCamera, canDuplicate } from '../core/scene/cameraLimit'
import { MODIFIER_LAMPS } from '../core/schema/types'
import type { Bounds, FloorPoint, LightNode, PropShape, SceneDocument, Transform, Vec3 } from '../core/schema/types'
import { defaultModifier, MODIFIER_LABELS, type Modifier, type ModifierKind } from '../core/light/modifiers'
import { softboxDefaultsFor, type Softbox } from '../core/light/modifiers/softbox'
import { moveToDistance, tiltAboutTarget } from '../core/scene/lampPosition'
import { showInSmallPlan } from '../engine/plan/PlanCamera'
import { getCameraPose } from '../engine/cameraPose'
import { getObstacleBoxes } from '../engine/obstacleBoxes'
import { afterNextFrame, hasMeterProbe, meterAverageLuminance } from '../engine/metering'
import { getObject, SCENE_ROOT_ID, subscribeRegistry } from '../engine/objectRegistry'
import { dropHeight } from '../engine/placement'
import { useDocumentStore } from '../store/documentStore'
import { useEditorStore } from '../store/editorStore'
import { activeShot } from '../store/resolvedNode'
import * as THREE from 'three'

export const SHAPE_LABELS: Record<PropShape, string> = { box: 'Box', sphere: 'Sphere', cylinder: 'Cylinder', plane: 'Plane' }

const doc = () => useDocumentStore.getState()
const editor = () => useEditorStore.getState()

/** `label` with the next free counter: "Box 1", then "Box 2" (one more than the highest "<label> <n>" in use). */
function nextName(nodes: Record<string, { name: string }>, label: string): string {
  const prefix = `${label} `
  let max = 0
  for (const n of Object.values(nodes)) {
    const rest = n.name.startsWith(prefix) ? n.name.slice(prefix.length) : ''
    if (/^\d+$/.test(rest)) max = Math.max(max, Number(rest))
  }
  return `${prefix}${max + 1}`
}

/**
 * Adds a prop named by shape with the next free counter ("Box 1", "Box 2") and selects it. `at` (a point on the floor, from a ring) puts
 * it there, standing on the floor as at the origin; without it, it stands at the origin.
 */
export function addProp(shape: PropShape, at?: Vec3): void {
  if (doc().readOnly) return
  const label = SHAPE_LABELS[shape]
  let created = ''
  doc().apply((draft) => {
    const prop = createProp(shape, nextName(draft.nodes, label))
    if (at) prop.transform.position = { ...prop.transform.position, x: at.x, z: at.z }
    addNode(draft, prop)
    created = prop.id
  })
  if (created) editor().select(created)
}

/**
 * Adds a wall from `start` to `end` on the floor (the wall tool, M3 Task 5), named "Wall 1", "Wall 2" ..., in one undo step, without
 * selecting it (drawing goes on). Returns its id, or null when nothing was added: a wall of no length, or a read-only scene.
 */
export function addWall(start: FloorPoint, end: FloorPoint): string | null {
  if (doc().readOnly) return null
  let created: string | null = null
  doc().apply((draft) => {
    const wall = createWall(start, end, nextName(draft.nodes, 'Wall'))
    if (!wall) return
    addNode(draft, wall)
    created = wall.id
  })
  return created
}

/** Where addLight places a new sun or moon: 5 m from the centre of the grid, 45 degrees up, to the south-east. It shines from there toward the centre. */
const NEW_SUN = { elevationDeg: 45, azimuthDeg: 135, distance: 5 }

/** How long the first light's exposure may wait for a rendered frame before the add is closed without it. */
const FIRST_LIGHT_METER_TIMEOUT_MS = 2000

/**
 * Aims a light or camera just added (from a ring) at its default target (`defaultTarget`, aim-lock design 2026-12-01, rule 6): its subject
 * is the selected prop or model when there is one, else the one (not a wall) nearest to `from` (where it was added: the ring's floor point,
 * else where it stands); it aims at the subject's top, no higher than 1.6 m, or 3 m ahead of it at 1.6 m on an empty floor. Inside the
 * add's own edit, so the add stays one undo step.
 */
function aimNew(draft: SceneDocument, id: string, from: Vec3): void {
  const node = draft.nodes[id]
  if (!node || !isAimable(node)) return
  // Walls are passed with their kind: `defaultTarget` leaves them out (subjectFrom).
  setTarget(draft, null, id, subjectFrom(from, yawOfRotation(transformOf(node).rotation), id))
}

/**
 * Adds a light from a preset, named by its label with the next free counter, 2 m above the floor at the origin, or above `at` (a point on
 * the floor, from a ring) when given (a sun or moon keeps its place in the sky: see `NEW_SUN`), selects it
 * and switches to Lit view. The document changes in one undo step; the view switch is editor state.
 *
 * The scene's first light source (no light nodes and no environment before the add) also sets the exposure: the gesture stays open until the frame that shows the new light has been rendered, the
 * view is metered, and the exposure committed inside the same gesture, so undo removes the light and the exposure together. When the view
 * cannot be metered (no canvas, no float render targets, nothing lit) the exposure is left alone.
 */
export function addLight(presetId: string, at?: Vec3, { aimed = false }: { aimed?: boolean } = {}): void {
  if (doc().readOnly) return
  const preset = LIGHT_PRESETS.find((p) => p.id === presetId)
  if (!preset) throw new Error(`Unknown light preset: ${presetId}`)
  let created = ''
  // "First" means the scene had no light source at all: no light nodes and no environment. A scene lit by a sky is already exposed.
  const first = !Object.values(doc().doc.nodes).some((n) => n.kind === 'light') && doc().doc.environment.source.kind === 'none'
  // One gesture around everything the document gets, so anything added to this action later joins the same undo step.
  doc().beginGesture()
  // The gesture is the add's own only while this scene is still loaded and nothing else has touched the history (another gesture beginning
  // or ending, an undo, a redo, a load). From then on it is not ours to close or to write into.
  const own = { load: doc().loadGeneration(), history: doc().historyGeneration() }
  const stillOwn = () => doc().loadGeneration() === own.load && doc().historyGeneration() === own.history
  let closed = false
  const close = () => {
    if (closed) return
    closed = true
    if (stillOwn()) doc().endGesture()
  }
  try {
    doc().apply((draft) => {
      const light = { ...createLight(preset.lightType, nextName(draft.nodes, preset.label)), ...preset.patch }
      if (preset.lightType === 'sun') light.transform = { ...light.transform, position: sunPositionFor(NEW_SUN.elevationDeg, NEW_SUN.azimuthDeg, NEW_SUN.distance) }
      else if (at) light.transform = { ...light.transform, position: { ...light.transform.position, x: at.x, z: at.z } }
      addNode(draft, light)
      if (aimed) aimNew(draft, light.id, at ?? light.transform.position)
      created = light.id
    })
  } catch (e) {
    close()
    throw e
  }
  if (!created) {
    close()
    return
  }
  editor().select(created)
  editor().setViewMode('lit')
  if (!first || !hasMeterProbe()) return close()
  meterFirstLight(created, stillOwn, close)
}

/**
 * Waits for the new light to be in the scene and a frame to be rendered with it, then commits the metered exposure (inside the caller's
 * open gesture) and calls `done`. The exposure is written only while `stillOwn()` says the gesture is the add's own, in the same scene,
 * with no undo, redo or other gesture in between; otherwise it is dropped. `done` is also called without committing when there is no
 * canvas to meter, and after a timeout as a backstop.
 */
function meterFirstLight(lightId: string, stillOwn: () => boolean, done: () => void): void {
  let settled = false
  let unsubscribe = () => {}
  const finish = (commit: boolean) => {
    if (settled) return
    settled = true
    unsubscribe()
    clearTimeout(timer)
    try {
      const average = commit ? meterAverageLuminance('editor') : null
      if (average !== null && average > 0 && !doc().readOnly && stillOwn()) {
        const ev = evForAverageLuminance(average)
        doc().apply((d) => setEnvironment(d, { exposureEv: ev }))
      }
    } finally {
      done()
    }
  }
  const timer = setTimeout(() => finish(false), FIRST_LIGHT_METER_TIMEOUT_MS)
  const whenFrame = () => {
    if (!afterNextFrame(() => finish(true))) finish(false)
  }
  if (getObject(lightId)) whenFrame()
  else {
    unsubscribe = subscribeRegistry(() => {
      if (!getObject(lightId)) return
      unsubscribe()
      whenFrame()
    })
  }
}

/** The height a new camera is placed at: standing eye height (metres). */
const NEW_CAMERA_HEIGHT = NEW_CAMERA_HEIGHT_M
/** A new camera keeps this far from props and models, measured as a ball of this radius resting on the floor (metres). */
const NEW_CAMERA_RADIUS = 0.3

/**
 * The subject a new light or camera is aimed at from `from` (aim-lock design, rule 1): the selected object, else the nearest, at its top (at
 * most 1.6 m). A selected light or camera that is aimed lends its target (camera-placement final review): adding cameras one after another,
 * each selected as it arrives, keeps circling the same subject.
 */
function subjectFrom(from: Vec3, facingYaw: number, exceptId: string | null = null): Vec3 {
  const selected = useEditorStore.getState().selectedId
  const d = doc().doc
  if (selected !== null && selected !== exceptId && Object.hasOwn(d.nodes, selected)) {
    const seen = resolveNode(d, activeShot(), selected)
    if (hasTarget(seen) && seen.target !== null) return parentToWorld(d, activeShot(), seen.parentId, seen.target)
  }
  const objects = (getObstacleBoxes() ?? []).map((b) => ({ id: b.id, kind: b.kind, top: b.max.y, centre: { x: (b.min.x + b.max.x) / 2, y: (b.min.y + b.max.y) / 2, z: (b.min.z + b.max.z) / 2 } }))
  return defaultTarget(from, objects, facingYaw, { preferredId: selected === exceptId ? null : selected })
}

/**
 * Where a new camera goes and what it looks at (camera-placement design). With the editor camera's pose: the subject is found from the floor
 * point in view (or `at`, a held floor point); the camera stands round the subject (`cameraAroundSubject`: toward the editor camera, 2.5-6 m
 * away, each further camera 30 degrees round), or at `at` when given, and looks at the subject. Where no spot round the subject is free, or
 * with no canvas, the earlier placement: the floor point in view (or the factory place), stepped clear of props and cameras.
 */
function newCameraTransform(existing: readonly Vec3[], base: Transform, bounds: Bounds, at?: Vec3): { transform: Transform; subject: Vec3 | null } {
  const pose = getCameraPose()
  if (!pose) return { transform: { ...base, position: freeCameraPosition(at ? { x: at.x, y: NEW_CAMERA_HEIGHT, z: at.z } : base.position, { x: 1, z: 0 }, existing) }, subject: null }
  const onFloor = at ? { x: at.x, y: NEW_CAMERA_RADIUS, z: at.z } : floorPointInView(pose.position, pose.direction, NEW_CAMERA_RADIUS)
  const subject = subjectFrom(onFloor, Math.atan2(-pose.direction.x, -pose.direction.z))
  const boxes = getObstacleBoxes() ?? []
  const around = at ? null : cameraAroundSubject(subject, pose.position, pose.direction, existing, boxes, bounds)
  if (around) return { transform: { ...base, position: around, rotation: aimAtTarget(around, subject, pose.direction) }, subject }
  const toCamera = { x: pose.position.x - onFloor.x, y: 0, z: pose.position.z - onFloor.z }
  const clear = clearOfBoxes(onFloor, toCamera, NEW_CAMERA_RADIUS, boxes)
  // To the right of the view, on the floor plane: the view direction turned a quarter turn clockwise seen from above.
  const ahead = Math.hypot(pose.direction.x, pose.direction.z) || 1
  const right = { x: -pose.direction.z / ahead, z: pose.direction.x / ahead }
  const stepped = freeCameraPosition({ x: clear.x, y: NEW_CAMERA_HEIGHT, z: clear.z }, right, existing)
  // Stepping aside can put it among the props: clear it again (horizontally, as a ball on the floor), then step again if that met a camera.
  const moved = clearOfBoxes({ x: stepped.x, y: NEW_CAMERA_RADIUS, z: stepped.z }, toCamera, NEW_CAMERA_RADIUS, boxes)
  const position = freeCameraPosition({ x: moved.x, y: stepped.y, z: moved.z }, right, existing)
  return { transform: { ...base, position, rotation: aimAtTarget(position, subject, pose.direction) }, subject }
}

/**
 * Adds a camera named "Camera 1", "Camera 2" ... in view of the editor camera, not on top of another (see `newCameraTransform`), and selects it.
 * `at` (a point on the floor, from a ring) stands in for the floor point in view: the camera goes above it by the same rules.
 * The scene's first camera also becomes the active camera, in the same undo step. Refused (nothing added) at the camera limit.
 */
export function addCamera(at?: Vec3, { aimed = false }: { aimed?: boolean } = {}): void {
  if (doc().readOnly || !canAddCamera(doc().doc)) return
  let created = ''
  doc().apply((draft) => {
    const camera = createCamera(nextName(draft.nodes, 'Camera'))
    const shot = activeShot()
    const existing = Object.values(draft.nodes)
      .filter((n) => n.kind === 'camera')
      .map((n) => transformOf(resolveNode(draft, shot, n.id)).position)
    const placed = newCameraTransform(existing, camera.transform, draft.bounds, at)
    camera.transform = placed.transform
    addNode(draft, camera)
    // Aimed (from a ring) at the subject it was placed round; with no canvas, as a light is.
    if (aimed) {
      if (placed.subject) setTarget(draft, null, camera.id, placed.subject)
      else aimNew(draft, camera.id, at ?? camera.transform.position)
    }
    if (draft.activeCameraId === null) setActiveCamera(draft, camera.id)
    created = camera.id
  })
  if (!created) return
  editor().select(created)
  // Seen at once in the Camera stage's small plan, which frames the objects (old minor D7).
  const seen = resolveNode(doc().doc, activeShot(), created)
  showInSmallPlan(parentToWorld(doc().doc, activeShot(), seen.parentId, transformOf(seen).position))
}

/** Makes a camera the one the camera view looks through. One undo step. */
export function makeCameraActive(id: string): void {
  if (doc().readOnly) return
  doc().apply((draft) => setActiveCamera(draft, id))
}

/**
 * "Look through": makes the camera active (one undo step, none when it already is) and shows the camera view: the editor layout becomes
 * split, the camera and split layouts stay as they are (the layout is editor state, not undoable).
 */
export function lookThrough(id: string): void {
  if (doc().readOnly) return
  if (doc().doc.activeCameraId !== id) makeCameraActive(id)
  if (editor().viewLayout === 'editor') editor().setViewLayout('split')
}

const worldQuat = new THREE.Quaternion()
const parentQuat = new THREE.Quaternion()

/**
 * Puts a camera where the editor camera is, looking the same way: its position and orientation become the editor camera's, in one undo step
 * (in the active shot, like any transform edit). A camera inside a parent is given the local transform that has the same world position and
 * orientation (the parent's scale is taken as 1: no screen control can make a parent). Its own scale is left as it is. Does nothing without a canvas.
 */
export function setCameraFromView(id: string, current: Transform): void {
  if (doc().readOnly) return
  const pose = getCameraPose()
  if (!pose) return
  const world = new THREE.Vector3(pose.position.x, pose.position.y, pose.position.z)
  worldQuat.set(pose.rotation.x, pose.rotation.y, pose.rotation.z, pose.rotation.w)
  const parent = getObject(id)?.parent
  if (parent) {
    parent.updateWorldMatrix(true, false)
    parent.worldToLocal(world)
    worldQuat.premultiply(parent.getWorldQuaternion(parentQuat).invert())
  }
  const next: Transform = {
    ...current,
    position: { x: world.x, y: world.y, z: world.z },
    rotation: { x: worldQuat.x, y: worldQuat.y, z: worldQuat.z, w: worldQuat.w },
  }
  const shot = activeShot()
  doc().apply((draft) => {
    const seen = Object.hasOwn(draft.nodes, id) ? resolveNode(draft, shot, id) : null
    // Read before the move (the draft changes under it): where it was, and what it was aimed at.
    const target = seen && hasTarget(seen) && seen.target ? { ...seen.target } : null
    const was = seen && seen.kind !== 'wall' ? { ...seen.transform.position } : null
    setTransform(draft, shot, id, next)
    // An aimed camera stays aimed (aim-lock design, rule 7): its target moves onto the view's centre line at the distance it had.
    if (target && was) {
      const f = forwardOf(next.rotation)
      // At the distance it had, brought in where that leaves the bounds, so it looks where the view looked (final review I2).
      const d = reachInBounds(next.position, f, Math.hypot(target.x - was.x, target.y - was.y, target.z - was.z), boundsInParent(draft, shot, seen!.parentId))
      // Looking (nearly) straight down or up the aim keeps a yaw of its own: the view's (the top of its picture), not the camera's old one.
      setTarget(draft, shot, id, { x: next.position.x + f.x * d, y: next.position.y + f.y * d, z: next.position.z + f.z * d }, yawOfRotation(next.rotation))
    }
  })
}

/** Duplicates the selected node (and everything under it) and selects the copy; refused when the copy would pass the camera limit. */
export function duplicateSelected(): void {
  const id = editor().selectedId
  if (id === null || doc().readOnly || !canDuplicate(doc().doc, id)) return
  let copy = ''
  doc().apply((draft) => {
    copy = duplicateNode(draft, id, newId)
  })
  if (copy) editor().select(copy)
}

/** Deletes the selected node and says so, with Undo (UX review m10: a delete was silent). Nothing without a selection or when read-only. */
export function deleteSelected(): void {
  const id = editor().selectedId
  if (id === null || doc().readOnly || !Object.hasOwn(doc().doc.nodes, id)) return
  const name = doc().doc.nodes[id]!.name
  doc().apply((draft) => removeNode(draft, id))
  editor().showNotice(`${name} deleted`, { undo: true })
}

/** Rests the selected node on the floor or the surface below it. `current` is its shown transform. */
export function dropSelectedToFloor(current: Transform): void {
  const id = editor().selectedId
  if (id === null) return
  const object = getObject(id)
  const root = getObject(SCENE_ROOT_ID)
  if (!object || !root) return
  const dy = dropHeight(object, root)
  if (dy === 0) return
  const world = object.getWorldPosition(new THREE.Vector3())
  world.y += dy
  const local = object.parent ? object.parent.worldToLocal(world) : world
  const next: Transform = { ...current, position: { x: local.x, y: local.y, z: local.z } }
  // A floor placement: the geometry rests on the floor, so the origin may be below y = 0 (not held there).
  doc().apply((draft) => setTransform(draft, activeShot(), id, next, { onFloor: true }))
}

export const REFERENCE_LABELS = { chrome: 'Chrome ball', grey18: 'Grey ball' } as const

/** The radius of a reference ball: a 25 cm ball. */
const BALL_RADIUS = 0.125

/**
 * Adds a 25 cm chrome or 18% grey ball resting on the floor where the editor camera looks (see `floorPointInView`), or at `at` (a point on
 * the floor, from a ring) when given, moved toward the camera until it is clear of every visible prop and model (see `clearOfBoxes`), and
 * selects it. One undo step.
 */
export function addReferenceSphere(surface: 'chrome' | 'grey18', at?: Vec3): void {
  if (doc().readOnly) return
  const label = REFERENCE_LABELS[surface]
  const pose = getCameraPose()
  const onFloor = at ? { x: at.x, y: BALL_RADIUS, z: at.z } : pose ? floorPointInView(pose.position, pose.direction, BALL_RADIUS) : { x: 0, y: BALL_RADIUS, z: 0 }
  // Not hidden inside an object standing there: moved toward the camera until it is clear of every visible prop and model.
  const toCamera = pose ? { x: pose.position.x - onFloor.x, y: 0, z: pose.position.z - onFloor.z } : { x: 0, y: 0, z: 0 }
  const place = clearOfBoxes(onFloor, toCamera, BALL_RADIUS, getObstacleBoxes() ?? [])
  let created = ''
  doc().apply((draft) => {
    const base = createProp('sphere', nextName(draft.nodes, label))
    const ball = {
      ...base,
      surface,
      transform: { ...base.transform, position: place, scale: { x: 0.25, y: 0.25, z: 0.25 } },
    }
    addNode(draft, ball)
    created = ball.id
  })
  if (created) editor().select(created)
}

/**
 * "Aim" (the object ring, spec 7.6): gives a free light or camera a target 3 m ahead of it at its own height (it turns level to face it, its
 * heading kept). One undo step, in the active shot. Nothing for an aimed node, a sun or moon, or in a read-only scene.
 */
/**
 * Release aim (aim-lock design, rules 5 and 9): frees an aimed light, camera, board or frame, keeping its rotation, in one undo step, and
 * shows "<name> is no longer aimed" with an Undo. Nothing (no undo step, no notice) when read-only, gone or free already.
 */
export function releaseAim(id: string): void {
  if (doc().readOnly || !Object.hasOwn(doc().doc.nodes, id)) return
  const shot = activeShot()
  const seen = resolveNode(doc().doc, shot, id)
  if (!isAimable(seen) || !hasTarget(seen) || seen.target === null) return
  doc().apply((draft) => setTarget(draft, shot, id, null))
  editor().showNotice(`${seen.name} is no longer aimed`, { undo: true })
}

export function aimAhead(id: string): void {
  if (doc().readOnly) return
  const shot = activeShot()
  doc().apply((draft) => {
    if (!Object.hasOwn(draft.nodes, id)) return
    const seen = resolveNode(draft, shot, id)
    if (!isAimable(seen) || !hasTarget(seen) || seen.target !== null) return
    // Along the way it points, brought in where 3 m ahead would leave the bounds, so it keeps its direction (final review I2).
    const { position, rotation } = seen.transform
    const reach = reachInBounds(position, forwardOf(rotation), DEFAULT_TARGET_AHEAD_M, boundsInParent(draft, shot, seen.parentId))
    setTarget(draft, shot, id, targetAhead(position, rotation, reach))
  })
}

/**
 * "Focus on target" (the camera drawer, spec 7.6): sets the camera's focus distance to its target's distance along the optical axis (see
 * `focusDistanceToTarget`). One undo step, in the active shot; nothing without a target.
 */
export function focusOnTarget(id: string): void {
  if (doc().readOnly) return
  const shot = activeShot()
  doc().apply((draft) => {
    if (!Object.hasOwn(draft.nodes, id)) return
    const seen = resolveNode(draft, shot, id)
    if (seen.kind !== 'camera' || seen.target === null) return
    const focusDistance = focusDistanceToTarget(seen.transform, seen.target, seen.focalLength)
    if (focusDistance !== seen.focusDistance) updateNode(draft, shot, id, { focusDistance })
  })
}

/** What the Light stage's ring calls a bounce board of each kind it adds: a white board, or a black flag. */
export const BOARD_LABELS: Partial<Record<BoardSurface, string>> = { white: 'Bounce board', black: 'Flag' }

/**
 * Adds a bounce board (M3 Task 5c) of `surface`, named "Bounce board 1" (or "Flag 1" for a black one), its centre 1.3 m above `at` (a point
 * on the floor, from a ring) or the origin, aimed like a light from a ring at the nearest object (`defaultTarget`), and selects it. One undo
 * step.
 */
export function addBoard(surface: BoardSurface, at?: Vec3): void {
  if (doc().readOnly) return
  const label = BOARD_LABELS[surface] ?? 'Bounce board'
  let created = ''
  doc().apply((draft) => {
    const board = { ...createBoard(nextName(draft.nodes, label)), surface }
    if (at) board.transform = { ...board.transform, position: { ...board.transform.position, x: at.x, z: at.z } }
    addNode(draft, board)
    aimNew(draft, board.id, at ?? board.transform.position)
    created = board.id
  })
  if (created) editor().select(created)
}

/** Turns bounce light on or off for the scene ("Bounce light"). One undo step. */
export function setBounceLight(on: boolean): void {
  if (doc().readOnly || doc().doc.bounce === on) return
  doc().apply((draft) => setBounce(draft, on))
}

/**
 * Adds a diffusion frame (M3 Task 5c-2), full grid, 4x4 ft, named "Diffusion frame 1" ..., its centre 1.3 m above `at` (a floor point, from a
 * ring) or the origin, aimed at the nearest object as a light from a ring is, and selects it. One undo step.
 */
export function addFrame(at?: Vec3): void {
  if (doc().readOnly) return
  let created = ''
  doc().apply((draft) => {
    const frame = createFrame(nextName(draft.nodes, 'Diffusion frame'))
    if (at) frame.transform = { ...frame.transform, position: { ...frame.transform.position, x: at.x, z: at.z } }
    addNode(draft, frame)
    aimNew(draft, frame.id, at ?? frame.transform.position)
    created = frame.id
  })
  if (created) editor().select(created)
}

/**
 * The lamp `id` as seen in the active shot when it can hold a modifier (light modifiers design, "Settings (UX)"), else null: the modifier
 * actions do nothing for another node, a light that holds none, a node that is gone, or in a read-only scene.
 */
function modifierLamp(id: string): LightNode | null {
  if (doc().readOnly || !Object.hasOwn(doc().doc.nodes, id)) return null
  const seen = resolveNode(doc().doc, activeShot(), id)
  return seen.kind === 'light' && MODIFIER_LAMPS.includes(seen.lightType) ? seen : null
}

/** Sets the lamp's modifier (or none) in the active shot: one document edit, so one undo step (or part of an open drag's). */
function writeModifier(id: string, modifier: Modifier | null): void {
  const shot = activeShot()
  doc().apply((draft) => updateNode(draft, shot, id, { modifier }))
}

/** Fits a modifier of `kind`, at its defaults, to a lamp that has none (in the active shot). One undo step. */
export function addModifier(id: string, kind: ModifierKind): void {
  const lamp = modifierLamp(id)
  if (!lamp || lamp.modifier !== null) return
  writeModifier(id, defaultModifier(kind))
}

/** Replaces the lamp's modifier with a new one of `kind`, at its defaults, in one undo step. Nothing for a lamp without one. */
export function replaceModifier(id: string, kind: ModifierKind): void {
  const lamp = modifierLamp(id)
  if (!lamp || lamp.modifier === null) return
  writeModifier(id, defaultModifier(kind))
}

/**
 * Reset to defaults: the lamp's soft box back to its shape's defaults, keeping its shape, whether its body is shown and whether it is on
 * (a switched-off box stays off: owner decision, 2026-12-14). One undo step.
 */
export function resetModifier(id: string): void {
  const lamp = modifierLamp(id)
  const current = lamp?.modifier
  if (!current) return
  writeModifier(id, { ...softboxDefaultsFor(current.shape), showBody: current.showBody, enabled: current.enabled })
}

/**
 * Removes the lamp's modifier (in the active shot; from the base node, every shot's override of it goes too: see `updateNode`) and says
 * so, "Removed the soft box from <name>", with Undo, as a delete does. One undo step.
 */
export function removeModifier(id: string): void {
  const lamp = modifierLamp(id)
  const current = lamp?.modifier
  if (!lamp || !current) return
  writeModifier(id, null)
  editor().showNotice(`Removed the ${MODIFIER_LABELS[current.kind].toLowerCase()} from ${lamp.name}`, { undo: true })
}

/**
 * Changes fields of the lamp's soft box (in the active shot), read from the document at the moment of the edit, so each step of a slider's
 * drag builds on the last (a function `patch` is given the soft box as it is then). One document edit: a slider's drag is one undo step, as other light settings are.
 */
export function setModifier(id: string, patch: Partial<Softbox> | ((current: Softbox) => Partial<Softbox>)): void {
  const lamp = modifierLamp(id)
  const current = lamp?.modifier
  if (!current) return
  writeModifier(id, { ...current, ...(typeof patch === 'function' ? patch(current) : patch) })
}

/**
 * Distance to subject (the soft box's Position group): moves the lamp `metres` from its target along the line it shines on, still aimed
 * (see `moveToDistance`), in the active shot. Held inside the bounds as any move is. Nothing for a free lamp.
 */
export function setLampDistance(id: string, metres: number): void {
  const lamp = modifierLamp(id)
  if (!lamp || lamp.target === null) return
  const shot = activeShot()
  doc().apply((draft) => setTransform(draft, shot, id, moveToDistance(lamp, metres)))
}

/** Tilt (the soft box's Position group): swings an aimed lamp up or down around its target, or pitches a free one (see `tiltAboutTarget`). */
export function setLampTilt(id: string, deg: number): void {
  const lamp = modifierLamp(id)
  if (!lamp) return
  const shot = activeShot()
  doc().apply((draft) => setTransform(draft, shot, id, tiltAboutTarget(lamp, deg)))
}
