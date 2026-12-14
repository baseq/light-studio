import * as THREE from 'three'
import { gelTint, linearToSrgbHex } from '../../core/light/gels'
import { horizontalFovDeg } from '../../core/optics/lens'
import { yawOfRotation } from '../../core/scene/aim'
import { isAimable, setTarget } from '../../core/scene/edit'
import { resolveNode } from '../../core/scene/resolve'
import { clampFloorToBounds, clampToBounds } from '../../core/scene/bounds'
import { boardSurface, panelMetres, type BoardSurface } from '../../core/scene/modifiers'
import { jointsAt, moveCorner, wallLength, wallTransform } from '../../core/scene/walls'
import type { FloorPoint, LightNode, LightType, SceneNode, Transform, Vec3 } from '../../core/schema/types'
import { emitterOf, faceAxes } from '../../core/light/emitter'
import { frameCoverage, type Diffuser } from '../../core/light/bounce'
import { frameDiffuser } from '../../core/light/bounceSurfaces'
import { boxOfPoints, convexHull, planToScreen, screenToPlan, segmentDistance, yawFromHandle, type FloorBox, type PlanPoint } from '../../core/view/plan'
import type { Rect } from '../../core/view/viewRects'
import { useDocumentStore } from '../../store/documentStore'
import { useEditorStore } from '../../store/editorStore'
import { activeShot } from '../../store/resolvedNode'
import { aimLive, liveTargetOf, parentToWorld, setTargetPreview, targetPreview, worldToParent } from '../aimLive'
import { commitTransform, holdInBounds, restoreTransform } from '../commitTransform'
import { EDITOR_ONLY, PLAN_HIDDEN } from '../editorOnly'
import { requestFrame } from '../frames'
import { getObject } from '../objectRegistry'
import { effectivelyVisible, pickScene } from '../scenePick'
import { invalidateShadows } from '../ShadowFitter'
import { cameraInsetOnPage, editorRectOnPage } from '../views/viewState'

/**
 * What the plan view (M3 Task 3) needs of the scene, shared by its renderer, its controls, the hold detector's pick and the overlay: where
 * the plan is drawn on the page, which objects are where on the floor, what a press there picks, and moving and turning an object on the
 * floor. Positions are world X and Z exactly, read from the registered three.js objects (so a drag in progress, which moves an object before
 * it is committed, is seen too).
 */

/** The plan's camera and the canvas it draws on, set by PlanCamera while it is mounted. */
let camera: THREE.OrthographicCamera | null = null
let canvas: HTMLCanvasElement | null = null

export function setPlanCamera(c: THREE.OrthographicCamera | null, el: HTMLCanvasElement | null): void {
  camera = c
  canvas = el
}

export function planCamera(): THREE.OrthographicCamera | null {
  return camera
}

/** Whether the editor view shows the plan now. */
export const planShown = (): boolean => useEditorStore.getState().editorProjection === 'plan'

/** The plan's rectangle on the page (CSS px): the editor view's; with no canvas yet, the window's. Null with no editor view. */
export function planRect(): Rect | null {
  const c = canvas?.getBoundingClientRect() ?? { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight }
  return editorRectOnPage(c)
}

/** The camera view's rectangle on the page (CSS px) when it is the inset drawn over the plan (M3 Task 6); null otherwise. */
export function planCameraInset(): Rect | null {
  return cameraInsetOnPage(canvas?.getBoundingClientRect() ?? { left: 0, top: 0 })
}

/** How much of the canvas, from each edge, the screen covers (its top bar, an open drawer): a fit fits the scene into the rest of the plan. */
export type PlanInsets = { top: number; right: number; bottom: number; left: number }
let insets: PlanInsets = { top: 0, right: 0, bottom: 0, left: 0 }

/** Set by the screen that shows the plan (CSS px). */
export function setPlanFitInsets(next: PlanInsets): void {
  insets = next
}

export const planFitInsets = (): PlanInsets => insets

// ---- Frames and drags, for the overlay ----

let frames = 0
const frameListeners = new Set<() => void>()

/** Called by the view renderer after each frame that drew the plan: the overlay redraws from the objects as they were drawn. */
export function notePlanFrame(): void {
  frames++
  for (const l of [...frameListeners]) l()
}

export const planFrameCount = (): number => frames

export function subscribePlanFrames(listener: () => void): () => void {
  frameListeners.add(listener)
  return () => frameListeners.delete(listener)
}

// ---- A tool that takes the plan's one-finger presses (wall mode) ----

/**
 * A tool that owns the plan's one-finger (or left-button) presses while it is set (wall mode, src/ui/plan/WallTool.tsx), in floor points:
 * `press` where the finger went down; `drag` at each move once it has moved past the tap allowance; `release` where it came up (`tap`: it
 * never moved past the allowance); `cancel` when the gesture is abandoned (a second finger begins a pinch, a hold drops the pointer, the
 * plan's input goes away). Two fingers still pinch and pan; a read-only scene ignores the tool. `fine`: Fine is on (the toggle, or Shift held
 * with that move or release).
 */
export type PlanTool = {
  press(at: PlanPoint): void
  drag(at: PlanPoint, fine: boolean): void
  release(at: PlanPoint, tap: boolean, fine: boolean): void
  cancel(): void
}

let tool: PlanTool | null = null

/** Sets (or clears, with null) the tool that takes the plan's presses. */
export function setPlanTool(t: PlanTool | null): void {
  tool = t
}

export const planTool = (): PlanTool | null => tool

/** The object being dragged on the plan now (its distance to the nearest object is shown), or null. */
let dragging: string | null = null

export function setPlanDragging(id: string | null): void {
  dragging = id
}

export const planDragging = (): string | null => dragging

// ---- The scene seen from above ----

const v = new THREE.Vector3()
const corner = new THREE.Vector3()

/** Where an object is on the floor (its world X and Z) and its height (world Y). */
export function worldPositionOf(object: THREE.Object3D): Vec3 {
  object.updateWorldMatrix(true, false)
  v.setFromMatrixPosition(object.matrixWorld)
  return { x: v.x, y: v.y, z: v.z }
}

/**
 * The direction an object faces on the floor (unit): its local -Z seen from above; for an object facing straight up or down, its local +Y
 * seen from above instead (the top of a light aimed at the floor).
 */
export function headingOf(object: THREE.Object3D): PlanPoint {
  object.updateWorldMatrix(true, false)
  v.set(0, 0, -1).transformDirection(object.matrixWorld)
  if (Math.hypot(v.x, v.z) < 1e-6) v.set(0, 1, 0).transformDirection(object.matrixWorld)
  const len = Math.hypot(v.x, v.z)
  return len < 1e-9 ? { x: 0, z: -1 } : { x: v.x / len, z: v.z / len }
}

/** The yaw an object faces on the floor (see `yawFromHandle`: 0 north, -pi/2 east). */
export function yawOf(object: THREE.Object3D): number {
  return yawFromHandle({ x: 0, z: 0 }, headingOf(object))
}

/** The nodes of the scene as seen in the active shot, shown (it and every parent visible) and with an object. */
function shownNodes(): { node: SceneNode; object: THREE.Object3D }[] {
  const doc = useDocumentStore.getState().doc
  const shot = activeShot()
  const out: { node: SceneNode; object: THREE.Object3D }[] = []
  for (const id of Object.keys(doc.nodes)) {
    const object = getObject(id)
    if (!object || !effectivelyVisible(object)) continue
    out.push({ node: resolveNode(doc, shot, id), object })
  }
  return out
}

/** A sun (a moon is a sun light too) stands far off in the sky: it is no object on the floor (it is neither fitted nor measured to). */
const inSky = (n: SceneNode) => n.kind === 'light' && n.lightType === 'sun'

/** What the plan draws of an object: the outline of its own meshes seen from above (not its children's), and their floor box. */
export type Footprint = { hull: PlanPoint[]; box: FloorBox; centre: PlanPoint }

/**
 * The footprint of a node's object: the convex hull, seen from above, of the bounding boxes of its own meshes (editor helpers and child
 * nodes left out); a light, a camera or a model not yet loaded is its position alone.
 */
export function footprintOf(id: string): Footprint | null {
  const object = getObject(id)
  if (!object) return null
  object.updateWorldMatrix(true, true)
  const points: PlanPoint[] = []
  const visit = (o: THREE.Object3D) => {
    if (o !== object && (o.userData[EDITOR_ONLY] === true || o.userData[PLAN_HIDDEN] === true || typeof (o.userData as { nodeId?: unknown }).nodeId === 'string')) return
    if (!o.visible) return
    const mesh = o as THREE.Mesh
    if (mesh.isMesh && mesh.geometry) {
      const g = mesh.geometry
      if (!g.boundingBox) g.computeBoundingBox()
      const b = g.boundingBox!
      for (let i = 0; i < 8; i++) {
        corner.set(i & 1 ? b.max.x : b.min.x, i & 2 ? b.max.y : b.min.y, i & 4 ? b.max.z : b.min.z).applyMatrix4(mesh.matrixWorld)
        points.push({ x: corner.x, z: corner.z })
      }
    }
    for (const c of o.children) visit(c)
  }
  visit(object)
  const p = worldPositionOf(object)
  if (points.length === 0) points.push({ x: p.x, z: p.z })
  return { hull: convexHull(points), box: boxOfPoints(points), centre: { x: p.x, z: p.z } }
}

/**
 * The shown objects as the plan names them for assistive technology (UX review p4): each one's name, its label (the name, or "Box, 1 of 2"
 * when objects share it) and the middle of its footprint (a light or a camera: its position).
 */
export function planObjects(): { id: string; name: string; label: string; at: PlanPoint }[] {
  const out: { id: string; name: string; label: string; at: PlanPoint }[] = []
  for (const { node } of shownNodes()) {
    const f = footprintOf(node.id)
    if (f) out.push({ id: node.id, name: node.name, label: node.name, at: { x: (f.box.minX + f.box.maxX) / 2, z: (f.box.minZ + f.box.maxZ) / 2 } })
  }
  // Objects sharing a name are told apart by their place in the scene's order (`nodeOrder`, as the Objects list shows it; the nodes' keys
  // are not it: an undone delete puts a node's key last): "Box, 1 of 2" (deferred-minors B2).
  const order = new Map(useDocumentStore.getState().doc.nodeOrder.map((id, i) => [id, i]))
  out.sort((a, b) => (order.get(a.id) ?? Infinity) - (order.get(b.id) ?? Infinity))
  const count = new Map<string, number>()
  for (const o of out) count.set(o.name, (count.get(o.name) ?? 0) + 1)
  const seen = new Map<string, number>()
  for (const o of out) {
    const n = count.get(o.name)!
    if (n < 2) continue
    const k = (seen.get(o.name) ?? 0) + 1
    seen.set(o.name, k)
    o.label = `${o.name}, ${k} of ${n}`
  }
  return out
}

/**
 * The floor boxes of the shown objects, a sun's or moon's left out: what the small inset plan frames (camera-placement design, rule 7).
 * Walls are left out too: they run along the set, so framing them is framing the set, which the small plan is there to avoid (old minor
 * D7). Lights and cameras stay in: they are what the Camera stage works with.
 */
export function planFitBoxes(): FloorBox[] {
  const out: FloorBox[] = []
  for (const { node } of shownNodes()) {
    if (inSky(node) || node.kind === 'wall') continue
    const f = footprintOf(node.id)
    if (f) out.push(f.box)
  }
  return out
}

/**
 * The shown objects seen edge-on from above (a standing plane): their footprint has no area, so the plan's render draws nothing of them;
 * the overlay draws them as a line between the ends given here.
 */
export function planEdgeOnSegments(): { id: string; a: PlanPoint; b: PlanPoint }[] {
  const out: { id: string; a: PlanPoint; b: PlanPoint }[] = []
  for (const { node } of shownNodes()) {
    if (node.kind !== 'prop' && node.kind !== 'model') continue
    const f = footprintOf(node.id)
    if (!f || f.hull.length < 2) continue
    let area = 0
    for (let i = 0; i < f.hull.length; i++) {
      const p = f.hull[i]!
      const q = f.hull[(i + 1) % f.hull.length]!
      area += p.x * q.z - q.x * p.z
    }
    if (Math.abs(area) / 2 > 1e-6) continue
    // The two points farthest apart.
    let a = f.hull[0]!
    let b = f.hull[1]!
    for (const p of f.hull) for (const q of f.hull) if (Math.hypot(q.x - p.x, q.z - p.z) > Math.hypot(b.x - a.x, b.z - a.z)) [a, b] = [p, q]
    out.push({ id: node.id, a, b })
  }
  return out
}

/** The other shown objects a dragged one can be measured to: not itself, its children or its parents; no sun or moon, and no wall. */
export function measurableFrom(id: string): { id: string; name: string; box: FloorBox }[] {
  const doc = useDocumentStore.getState().doc
  const related = new Set<string>([id])
  for (let p = Object.hasOwn(doc.nodes, id) ? doc.nodes[id]!.parentId : null; p !== null && Object.hasOwn(doc.nodes, p); p = doc.nodes[p]!.parentId) related.add(p)
  const out: { id: string; name: string; box: FloorBox }[] = []
  for (const { node } of shownNodes()) {
    if (inSky(node) || node.kind === 'wall' || related.has(node.id)) continue
    let ancestor = false
    for (let p = node.parentId; p !== null && Object.hasOwn(doc.nodes, p); p = doc.nodes[p]!.parentId) if (p === id) ancestor = true
    if (ancestor) continue
    const f = footprintOf(node.id)
    if (f) out.push({ id: node.id, name: node.name, box: f.box })
  }
  return out
}

/** A light, a camera or a bounce board as the plan draws it: a symbol at its floor position, turned to its heading, with its name. */
export type PlanSymbol =
  | {
      kind: 'light'
      id: string
      name: string
      at: PlanPoint
      yaw: number
      enabled: boolean
      inSky: boolean
      lightType: LightType
      /** A spot's full cone angle (degrees). */
      coneDeg: number
      /** Its height above the floor (metres). */
      height: number
      /** The world direction it shines along (unit: its local -Z). */
      aim: { x: number; y: number; z: number }
      /**
       * What its beam is drawn as, from its emitter: a wedge of `deg` (a spot's cone, a gridded box's grid angle), a half disc (a panel or a
       * box without a grid), or none (a bulb, the sun).
       */
      beam: { shape: 'wedge'; deg: number } | { shape: 'half' } | null
      /**
       * The soft box fitted to it and turned on, or null (a bare lamp, a panel, a box that is off): `faceM` the length of its face's projection
       * on the floor measured across the aim (the face's width for a level lamp and box, its height for a box rolled a quarter turn), `rollRad`
       * its roll, `gridDeg` its grid's angle with a grid on, else null; `footprint` the face's four corners seen from above (projected on the
       * floor), as offsets in metres from the lamp (a lamp aimed steeply down draws its box so: the face lies nearly flat).
       */
      box: { faceM: number; rollRad: number; gridDeg: number | null; footprint: [PlanPoint, PlanPoint, PlanPoint, PlanPoint] } | null
      /** With a gel, the gelled colour at full brightness as `#rrggbb` (as its helper shows it); null without one. */
      gelColour: string | null
      /** Whether it can be aimed (not a sun or moon), and where it is aimed in the world (null: free). */
      aimable: boolean
      target: Vec3 | null
      /**
       * The diffusion frame its beam passes through (M3 Task 5c-2; the one covering most of it), seen from above: its ends, its middle, and
       * its normal on the floor away from the light (unit); null when none.
       */
      diffuser: { frameId: string; a: PlanPoint; b: PlanPoint; centre: PlanPoint; height: number; out: PlanPoint } | null
    }
  | { kind: 'camera'; id: string; name: string; at: PlanPoint; yaw: number; active: boolean; fovRad: number; focusDistance: number; height: number; aimable: true; target: Vec3 | null }
  | {
      /** A bounce board (M3 Task 5c): its panel seen edge-on from above, a line from `a` to `b` (its width along the floor), in its surface's colour. */
      kind: 'board'
      id: string
      name: string
      at: PlanPoint
      yaw: number
      height: number
      a: PlanPoint
      b: PlanPoint
      /** A tilted panel's footprint outline (its corners), or null. */
      outline: PlanPoint[] | null
      surface: BoardSurface
      colour: string
      aimable: true
      target: Vec3 | null
    }
  | {
      /** A diffusion frame (M3 Task 5c-2): its cloth seen edge-on from above, a line from `a` to `b`. */
      kind: 'frame'
      id: string
      name: string
      at: PlanPoint
      yaw: number
      height: number
      a: PlanPoint
      b: PlanPoint
      outline: PlanPoint[] | null
      aimable: true
      target: Vec3 | null
    }

/** A panel tilted less than this (its footprint's depth across its line, metres) is drawn as its line alone. */
const TILTED_PANEL_M = 0.05

/**
 * The ends of a panel (its local X, `side` metres wide) seen from above, and, when it is tilted, the outline of its footprint (its four corners;
 * null for an upright panel, whose footprint is its line).
 */
function panelEnds(object: THREE.Object3D, side: number): { a: PlanPoint; b: PlanPoint; outline: PlanPoint[] | null } {
  const c = worldPositionOf(object)
  const m = new THREE.Matrix3().setFromMatrix4(object.matrixWorld)
  const x = new THREE.Vector3(side / 2, 0, 0).applyMatrix3(m)
  const y = new THREE.Vector3(0, side / 2, 0).applyMatrix3(m)
  const outline = Math.hypot(y.x, y.z) > TILTED_PANEL_M / 2 ? [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([i, j]) => ({ x: c.x + i! * x.x + j! * y.x, z: c.z + i! * x.z + j! * y.z })) : null
  return { a: { x: c.x - x.x, z: c.z - x.z }, b: { x: c.x + x.x, z: c.z + x.z }, outline }
}

const wp = new THREE.Vector3()
const wq = new THREE.Quaternion()
const ws = new THREE.Vector3()

/** An object's transform in the world. */
function worldTransformOf(object: THREE.Object3D): Transform {
  object.updateWorldMatrix(true, false)
  object.matrixWorld.decompose(wp, wq, ws)
  return { position: { x: wp.x, y: wp.y, z: wp.z }, rotation: { x: wq.x, y: wq.y, z: wq.z, w: wq.w }, scale: { x: ws.x, y: ws.y, z: ws.z } }
}

/** A frame covering less of a beam than this is not drawn as cutting it. */
const MIN_PLAN_COVERAGE = 0.05

/** The frame (of `frames`) a light's beam passes through most, as the plan draws it, or null. */
function diffuserOf(node: LightNode, object: THREE.Object3D, frames: { id: string; rect: Diffuser; a: PlanPoint; b: PlanPoint }[]): Extract<PlanSymbol, { kind: 'light' }>['diffuser'] {
  if (node.lightType === 'sun' || frames.length === 0) return null
  const p = worldPositionOf(object)
  const d = new THREE.Vector3(0, 0, -1).transformDirection(object.matrixWorld)
  const light = { lightType: node.lightType, position: p, direction: { x: d.x, y: d.y, z: d.z }, coneDeg: node.coneDeg, penumbra: node.penumbra }
  let best: (typeof frames)[number] | null = null
  let bestF = MIN_PLAN_COVERAGE
  for (const fr of frames) {
    const f = frameCoverage({ ...light, id: node.id, intensity: 1, colorKelvin: 5600, gel: { kind: 'none' }, width: node.width, height: node.height, modifier: node.modifier }, fr.rect)
    if (f > bestF) [best, bestF] = [fr, f]
  }
  if (!best) return null
  const c = best.rect.centre
  // Its normal on the floor, turned away from the light.
  let ox = best.rect.normal.x
  let oz = best.rect.normal.z
  if (ox * (c.x - p.x) + oz * (c.z - p.z) < 0) [ox, oz] = [-ox, -oz]
  const len = Math.hypot(ox, oz)
  // A frame lying flat has no direction on the floor: (0, 0), and its fan is drawn all round.
  const outDir = len > 1e-6 ? { x: ox / len, z: oz / len } : { x: 0, z: 0 }
  return { frameId: best.id, a: best.a, b: best.b, centre: { x: c.x, z: c.z }, height: c.y, out: outDir }
}

/** How the plan draws a light's beam and its fitted box, from what it emits (`emitterOf`) and how its object stands. */
function lightLook(node: LightNode, object: THREE.Object3D, aim: THREE.Vector3): Pick<Extract<PlanSymbol, { kind: 'light' }>, 'beam' | 'box'> {
  const e = emitterOf(node)
  if (e.kind === 'sun' || e.kind === 'point') return { beam: null, box: null }
  if (e.kind === 'spot') return { beam: { shape: 'wedge', deg: e.coneDeg }, box: null }
  const gridDeg = e.box && e.box.grid ? e.box.gridDeg : null
  const beam = gridDeg !== null ? ({ shape: 'wedge', deg: gridDeg } as const) : ({ shape: 'half' } as const)
  if (!e.box) return { beam, box: null }
  // The face's rectangle (its axes as the meter and the renderer turn it: from the lamp's own +X), measured across the aim on the floor.
  const m = new THREE.Matrix3().setFromMatrix4(object.matrixWorld)
  const x = new THREE.Vector3(1, 0, 0).applyMatrix3(m)
  const [ax, ay] = faceAxes(aim, e.rollRad, x)
  const h = headingOf(object)
  const across = { x: -h.z, z: h.x }
  const faceM = e.widthM * Math.abs(ax.x * across.x + ax.z * across.z) + e.heightM * Math.abs(ay.x * across.x + ay.z * across.z)
  const corner = (u: number, v: number): PlanPoint => ({ x: (ax.x * u * e.widthM + ay.x * v * e.heightM) / 2, z: (ax.z * u * e.widthM + ay.z * v * e.heightM) / 2 })
  const footprint: [PlanPoint, PlanPoint, PlanPoint, PlanPoint] = [corner(-1, -1), corner(1, -1), corner(1, 1), corner(-1, 1)]
  return { beam, box: { faceM, rollRad: e.rollRad, gridDeg, footprint } }
}

/** The shown lights, cameras, bounce boards and diffusion frames. */
export function planSymbols(): PlanSymbol[] {
  const activeCameraId = useDocumentStore.getState().doc.activeCameraId
  const out: PlanSymbol[] = []
  const shown = shownNodes()
  const frames = shown.flatMap(({ node, object }) => (node.kind === 'frame' ? [{ id: node.id, rect: frameDiffuser(node, worldTransformOf(object)), ...panelEnds(object, panelMetres(node.size)) }] : []))
  for (const { node, object } of shown) {
    if (node.kind !== 'light' && node.kind !== 'camera' && node.kind !== 'board' && node.kind !== 'frame') continue
    const p = worldPositionOf(object)
    const at = { x: p.x, z: p.z }
    const yaw = yawOf(object)
    const t = liveTargetOf(node.id, node)
    const target = t ? parentToWorld(object, t) : null
    if (node.kind === 'frame') {
      const { a, b, outline } = panelEnds(object, panelMetres(node.size))
      out.push({ kind: 'frame', id: node.id, name: node.name, at, yaw, height: p.y, a, b, outline, aimable: true, target })
    } else if (node.kind === 'board') {
      const { a, b, outline } = panelEnds(object, panelMetres(node.size))
      out.push({ kind: 'board', id: node.id, name: node.name, at, yaw, height: p.y, a, b, outline, surface: node.surface, colour: boardSurface(node.surface).color, aimable: true, target })
    } else if (node.kind === 'light') {
      const aim = new THREE.Vector3(0, 0, -1).transformDirection(object.matrixWorld)
      out.push({ kind: 'light', id: node.id, name: node.name, at, yaw, enabled: node.enabled, inSky: inSky(node), lightType: node.lightType, coneDeg: node.coneDeg, height: p.y, aim: { x: aim.x, y: aim.y, z: aim.z }, ...lightLook(node, object, aim), gelColour: node.gel.kind === 'none' ? null : linearToSrgbHex(gelTint(node.colorKelvin, node.gel)), aimable: isAimable(node), target, diffuser: diffuserOf(node, object, frames) })
    }
    else out.push({ kind: 'camera', id: node.id, name: node.name, at, yaw, active: node.id === activeCameraId, fovRad: (horizontalFovDeg(node.sensorWidth, node.focalLength) * Math.PI) / 180, focusDistance: node.focusDistance, height: p.y, aimable: true, target })
  }
  return out
}

/** How close (CSS px) a press must be to a light's or camera's symbol to pick it: a 44 px target. */
export const SYMBOL_HIT_PX = 22

/**
 * What a press at a page point of the plan picks, as a tap would select it: the light, camera, board or frame whose symbol (a panel's line)
 * is nearest within `SYMBOL_HIT_PX`, else the topmost shown object under it, else the nearest edge-on object's line within `SYMBOL_HIT_PX`;
 * and the floor point under it (exactly, at y = 0).
 */
export function pickPlan(clientX: number, clientY: number): { nodeId: string | null; floorPoint: Vec3 | null } {
  const rect = planRect()
  const view = useEditorStore.getState().planView
  if (!rect) return { nodeId: null, floorPoint: null }
  const f = screenToPlan(view, rect, { x: clientX, y: clientY })
  const floorPoint = { x: f.x, y: 0, z: f.z }
  let best: string | null = null
  let bestPx = SYMBOL_HIT_PX
  for (const s of planSymbols()) {
    const p = planToScreen(view, rect, s.at)
    const d = s.kind === 'board' || s.kind === 'frame' ? segmentDistance(f, s.a, s.b) / view.metresPerPixel : Math.hypot(p.x - clientX, p.y - clientY)
    if (d <= bestPx) {
      best = s.id
      bestPx = d
    }
  }
  if (best !== null) return { nodeId: best, floorPoint }
  const cam = camera
  if (!cam) return { nodeId: null, floorPoint }
  const ndc = { x: ((clientX - rect.x) / rect.width) * 2 - 1, y: -((clientY - rect.y) / rect.height) * 2 + 1 }
  const hit = pickScene(cam, ndc).nodeId
  if (hit !== null) return { nodeId: hit, floorPoint }
  // An object seen edge-on (a standing plane) is a line with no area that a ray straight down never meets: the nearest such line within
  // the same 44 px target picks it.
  let bestLine = SYMBOL_HIT_PX * view.metresPerPixel
  for (const s of planEdgeOnSegments()) {
    const d = segmentDistance(f, s.a, s.b)
    if (d <= bestLine) {
      best = s.id
      bestLine = d
    }
  }
  return { nodeId: best, floorPoint }
}

// ---- Moving and turning on the floor ----

const parentQ = new THREE.Quaternion()
const turn = new THREE.Quaternion()
const UP = new THREE.Vector3(0, 1, 0)

/** Puts an object's origin over floor point `p`, its height kept (in the world: an object under a parent is moved in its parent's space). */
export function moveOnFloor(object: THREE.Object3D, p: PlanPoint): void {
  const w = worldPositionOf(object)
  v.set(p.x, w.y, p.z)
  if (object.parent) {
    object.parent.updateWorldMatrix(true, false)
    object.parent.worldToLocal(v)
  }
  object.position.copy(v)
  object.updateMatrixWorld()
}

/** Turns an object about the vertical through its origin so it faces `yaw` on the floor (its tilt kept). */
export function turnOnFloor(object: THREE.Object3D, yaw: number): void {
  const delta = yaw - yawOf(object)
  if (delta === 0) return
  turn.setFromAxisAngle(UP, delta)
  // world' = R * world, with world = parent * local: local' = parent^-1 * R * parent * local.
  if (object.parent) object.parent.getWorldQuaternion(parentQ)
  else parentQ.identity()
  object.quaternion.premultiply(parentQ).premultiply(turn).premultiply(parentQ.invert())
  object.updateMatrixWorld()
}

/** After an object moved or turned without a document change: its shadows and a frame (the camera view sees it). */
export function objectChanged(): void {
  invalidateShadows()
  requestFrame()
}

/** Ends a move or turn: one undo step (none if it ended where it began). */
export function commitPlanEdit(id: string, object: THREE.Object3D): void {
  commitTransform(id, object)
}

/** Abandons a move or turn: the object goes back to its stored transform. */
export function abandonPlanEdit(id: string, object: THREE.Object3D): void {
  restoreTransform(id, object)
  object.updateMatrixWorld()
  objectChanged()
}

// ---- Aiming (M3 Task 4, spec 7.6): dragging a target ----

export { aimLive, planTargetDragging, worldTargetOf } from '../aimLive'

/**
 * Moves a node's target (a world point) while it is dragged: the object turns to it; nothing is committed yet. The target is held inside
 * the scene's bounds, as `setTarget` will store it.
 */
export function previewTarget(id: string, world: Vec3): Vec3 | null {
  const object = getObject(id)
  if (!object) return null
  const inside = clampToBounds(world, useDocumentStore.getState().doc.bounds)
  setTargetPreview({ id, target: worldToParent(object, inside) })
  aimLive(id, object)
  objectChanged()
  return inside
}

/** Ends a target drag: commits it as one undo step (none if it did not move), or abandons it (the object turns back). */
export function endTargetPreview(commit: boolean): void {
  const p = targetPreview()
  if (!p) return
  setTargetPreview(null)
  const object = getObject(p.id)
  const doc = useDocumentStore.getState()
  const before = liveTargetOf(p.id)
  const moved = !before || before.x !== p.target.x || before.y !== p.target.y || before.z !== p.target.z
  if (commit && moved && !doc.readOnly) {
    const shot = activeShot()
    // The heading the drag showed (it matters when the target ends straight below or above the object): committed as shown.
    const q = object?.quaternion
    const yaw = q ? yawOfRotation({ x: q.x, y: q.y, z: q.z, w: q.w }) : undefined
    doc.apply((draft) => {
      if (Object.hasOwn(draft.nodes, p.id)) setTarget(draft, shot, p.id, p.target, yaw)
    })
  } else if (object) {
    restoreTransform(p.id, object)
    object.updateMatrixWorld()
  }
  objectChanged()
}

/**
 * Puts an object's origin at world height `y` (held inside the scene's bounds), its floor position kept, turning it to its target if it is
 * aimed (the side view's drag).
 */
export function setHeightLive(id: string, object: THREE.Object3D, y: number): void {
  const p = worldPositionOf(object)
  const local = worldToParent(object, { x: p.x, y, z: p.z })
  object.position.set(local.x, local.y, local.z)
  object.updateMatrixWorld()
  holdInBounds(id, object)
  aimLive(id, object)
  objectChanged()
}

// ---- Walls (M3 Task 5): dragging a corner ----

/** The corner being dragged now (where it was and where it is shown), or null. */
let cornerDrag: { from: FloorPoint; to: FloorPoint } | null = null

export const wallCornerDragging = (): { from: FloorPoint; to: FloorPoint } | null => cornerDrag

/** Puts a wall's object where the wall would be with its ends `start` and `end` (nothing for a wall of no length). */
function placeWall(id: string, start: FloorPoint, end: FloorPoint): void {
  const object = getObject(id)
  const node = useDocumentStore.getState().doc.nodes[id]
  if (!object || node?.kind !== 'wall' || wallLength({ start, end }) === 0) return
  const t = wallTransform({ ...node, start, end })
  object.position.set(t.position.x, t.position.y, t.position.z)
  object.quaternion.set(t.rotation.x, t.rotation.y, t.rotation.z, t.rotation.w)
  object.scale.set(t.scale.x, t.scale.y, t.scale.z)
  object.updateMatrixWorld()
}

/**
 * Shows the corner at `from` (every wall end there) moved to `to` (held inside the scene's bounds, as `moveCorner` stores it), without a
 * document change: the walls meeting there follow.
 */
export function previewWallCorner(from: FloorPoint, to: FloorPoint): void {
  const doc = useDocumentStore.getState().doc
  to = clampFloorToBounds(to, doc.bounds)
  cornerDrag = { from, to }
  for (const j of jointsAt(doc, from)) {
    const w = doc.nodes[j.wallId]
    if (w?.kind !== 'wall') continue
    placeWall(j.wallId, j.end === 'start' ? to : w.start, j.end === 'end' ? to : w.end)
  }
  objectChanged()
}

/**
 * Ends a corner drag: `to` moves the corner at `from` there as one undo step (`moveCorner`; none when it did not move, and nothing when it
 * would leave a wall with no length), null abandons it. Either way the walls' objects end where the document puts them.
 */
export function endWallCorner(from: FloorPoint, to: FloorPoint | null): void {
  cornerDrag = null
  const store = useDocumentStore.getState()
  const ids = jointsAt(store.doc, from).map((j) => j.wallId)
  if (to && (to.x !== from.x || to.z !== from.z) && !store.readOnly) {
    try {
      store.apply((draft) => moveCorner(draft, activeShot(), from, to))
    } catch {
      // Refused (a wall would have no length): the walls go back.
    }
  }
  for (const id of ids) {
    const object = getObject(id)
    if (object) {
      restoreTransform(id, object)
      object.updateMatrixWorld()
    }
  }
  objectChanged()
}
