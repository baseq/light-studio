import { snapRelative, type DragScaler } from '../math/fineDrag'
import { snapScalar } from '../math/snap'
import type { Bounds } from '../schema/types'
import type { Rect } from './viewRects'

/**
 * The overhead plan (M3, spec 7.5): the scene seen straight down, north (-Z) at the top, +X to the right and +Z down the screen, at a zoom
 * in metres per CSS pixel. An object's plan position is its world X and Z exactly. Pure maths, in CSS pixels of the page (or of any
 * rectangle the plan is drawn in) and metres.
 */

/** A point on the floor plane, in metres. */
export type PlanPoint = { x: number; z: number }

/** What the plan shows: the floor point at the middle of its rectangle, and the zoom. */
export type PlanView = { centre: PlanPoint; metresPerPixel: number }

/** An axis-aligned box on the floor (the X and Z extent of an object), in metres. */
export type FloorBox = { minX: number; maxX: number; minZ: number; maxZ: number }

/** The closest the plan zooms in and the farthest it zooms out, in metres per CSS pixel. */
export const MIN_PLAN_MPP = 0.002
export const MAX_PLAN_MPP = 0.2
/** How wide an empty scene's plan is, in metres. */
export const EMPTY_PLAN_WIDTH_M = 10
/** The margin `fitPlan` leaves around the scene, in CSS pixels. */
export const FIT_MARGIN_PX = 48

/** The plan view a fresh session starts from (before a first fit). */
export const DEFAULT_PLAN_VIEW: PlanView = { centre: { x: 0, z: 0 }, metresPerPixel: 0.01 }

/** Where a floor point is drawn in `rect`. */
export function planToScreen(v: PlanView, rect: Rect, p: PlanPoint): { x: number; y: number } {
  return {
    x: rect.x + rect.width / 2 + (p.x - v.centre.x) / v.metresPerPixel,
    y: rect.y + rect.height / 2 + (p.z - v.centre.z) / v.metresPerPixel,
  }
}

/** Whether the plan drawn in `rect` shows the floor point `p` at least `marginPx` in from its edges. */
export function planViewShows(v: PlanView, rect: Rect, p: PlanPoint, marginPx: number): boolean {
  const s = planToScreen(v, rect, p)
  return s.x >= rect.x + marginPx && s.x <= rect.x + rect.width - marginPx && s.y >= rect.y + marginPx && s.y <= rect.y + rect.height - marginPx
}

/** The floor point drawn at a point of `rect` (the inverse of `planToScreen`). */
export function screenToPlan(v: PlanView, rect: Rect, s: { x: number; y: number }): PlanPoint {
  return {
    x: v.centre.x + (s.x - rect.x - rect.width / 2) * v.metresPerPixel,
    z: v.centre.z + (s.y - rect.y - rect.height / 2) * v.metresPerPixel,
  }
}

/** The distance from `p` to the segment from `a` to `b` (to the nearer end past either end). */
export function segmentDistance(p: PlanPoint, a: PlanPoint, b: PlanPoint): number {
  const dx = b.x - a.x
  const dz = b.z - a.z
  const len2 = dx * dx + dz * dz
  const t = len2 === 0 ? 0 : Math.min(1, Math.max(0, ((p.x - a.x) * dx + (p.z - a.z) * dz) / len2))
  return Math.hypot(p.x - (a.x + t * dx), p.z - (a.z + t * dz))
}

/** Holds a zoom between `MIN_PLAN_MPP` and `MAX_PLAN_MPP`. */
export function clampPlanZoom(mpp: number): number {
  if (Number.isNaN(mpp)) return MAX_PLAN_MPP
  return Math.min(MAX_PLAN_MPP, Math.max(MIN_PLAN_MPP, mpp))
}

/**
 * The view that shows every box with `marginPx` around them in `rect`: centred on their union, zoomed so the wider of its two spans (for
 * the rectangle) fills the rectangle less the margins. No boxes: 10 m wide about the origin; boxes with no extent (a lone light): 10 m wide
 * about them. The zoom is clamped.
 */
export function fitPlan(boxes: readonly FloorBox[], rect: Rect, marginPx = FIT_MARGIN_PX): PlanView {
  const width = Math.max(1, rect.width)
  const height = Math.max(1, rect.height)
  if (boxes.length === 0) return { centre: { x: 0, z: 0 }, metresPerPixel: clampPlanZoom(EMPTY_PLAN_WIDTH_M / width) }
  let minX = Infinity
  let maxX = -Infinity
  let minZ = Infinity
  let maxZ = -Infinity
  for (const b of boxes) {
    minX = Math.min(minX, b.minX)
    maxX = Math.max(maxX, b.maxX)
    minZ = Math.min(minZ, b.minZ)
    maxZ = Math.max(maxZ, b.maxZ)
  }
  const centre = { x: (minX + maxX) / 2, z: (minZ + maxZ) / 2 }
  const spanX = maxX - minX
  const spanZ = maxZ - minZ
  if (spanX <= 0 && spanZ <= 0) return { centre, metresPerPixel: clampPlanZoom(EMPTY_PLAN_WIDTH_M / width) }
  // A rectangle too small for its margins is filled to its edges.
  const roomX = width > 2 * marginPx ? width - 2 * marginPx : width
  const roomZ = height > 2 * marginPx ? height - 2 * marginPx : height
  return { centre, metresPerPixel: clampPlanZoom(Math.max(spanX / roomX, spanZ / roomZ)) }
}

/** The least span the small inset plan frames about its objects (metres): one table does not fill it. */
export const SMALL_PLAN_MIN_SPAN_M = 4

/**
 * What a fit frames: the set's boundary in the full-size plan (plan-fit design); in the small inset plan (the camera stage), the objects'
 * floor boxes, at least 4 m across about their middle, or the boundary when there are none (camera-placement design, rule 7).
 */
export function planFitTarget(small: boolean, objects: readonly FloorBox[], bounds: Bounds): FloorBox[] {
  if (!small || objects.length === 0) return [boundsFloorBox(bounds)]
  const cx = (Math.min(...objects.map((b) => b.minX)) + Math.max(...objects.map((b) => b.maxX))) / 2
  const cz = (Math.min(...objects.map((b) => b.minZ)) + Math.max(...objects.map((b) => b.maxZ))) / 2
  const h = SMALL_PLAN_MIN_SPAN_M / 2
  return [...objects, { minX: cx - h, maxX: cx + h, minZ: cz - h, maxZ: cz + h }]
}

/**
 * `fitPlan` in the part of `shown` that `hole` (the camera view drawn over the plan, as the inset) leaves clear: of the four areas beside,
 * above and below it, the one that shows the boxes largest. No hole, or one outside `shown`: `shown` itself.
 */
export function fitPlanAround(boxes: readonly FloorBox[], shown: Rect, hole: Rect | null): { view: PlanView; area: Rect } {
  const x0 = shown.x
  const y0 = shown.y
  const x1 = shown.x + shown.width
  const y1 = shown.y + shown.height
  const overlaps = hole !== null && hole.x < x1 && hole.x + hole.width > x0 && hole.y < y1 && hole.y + hole.height > y0
  if (!overlaps) return { view: fitPlan(boxes, shown), area: shown }
  const candidates: Rect[] = [
    { x: x0, y: y0, width: hole.x - x0, height: shown.height },
    { x: hole.x + hole.width, y: y0, width: x1 - (hole.x + hole.width), height: shown.height },
    { x: x0, y: y0, width: shown.width, height: hole.y - y0 },
    { x: x0, y: hole.y + hole.height, width: shown.width, height: y1 - (hole.y + hole.height) },
  ].filter((r) => r.width > 0 && r.height > 0)
  let best: { view: PlanView; area: Rect } | null = null
  for (const area of candidates) {
    const view = fitPlan(boxes, area)
    if (!best || view.metresPerPixel < best.view.metresPerPixel) best = { view, area }
  }
  return best ?? { view: fitPlan(boxes, shown), area: shown }
}

/**
 * The view at zoom `mpp` (clamped) that draws the floor point `world` at the point `at` of `rect`: a pinch or a wheel turn zooms about the
 * fingers or the cursor this way, and a drag pans this way (the same zoom).
 */
export function planViewAbout(rect: Rect, at: { x: number; y: number }, world: PlanPoint, mpp: number): PlanView {
  const m = clampPlanZoom(mpp)
  return {
    centre: {
      x: world.x - (at.x - rect.x - rect.width / 2) * m,
      z: world.z - (at.y - rect.y - rect.height / 2) * m,
    },
    metresPerPixel: m,
  }
}

/**
 * The direction (unit, on the floor) an object turned by `yaw` about the vertical faces: its local -Z, R_y(yaw) applied to (0, 0, -1),
 * which is (-sin yaw, 0, -cos yaw). Yaw 0 faces north (-Z), -pi/2 east (+X).
 */
export function directionOfYaw(yaw: number): PlanPoint {
  return { x: -Math.sin(yaw), z: -Math.cos(yaw) }
}

/** The yaw that faces from `centre` towards `toward` (the inverse of `directionOfYaw`); 0 when they are the same point. */
function yawToward(centre: PlanPoint, toward: PlanPoint): number {
  const dx = toward.x - centre.x
  const dz = toward.z - centre.z
  if (dx === 0 && dz === 0) return 0
  return Math.atan2(-dx, -dz)
}

/**
 * The yaw (radians, about the vertical) that turns an object at `centre` to face its rotate handle at `handle`: the handle sits along the
 * object's local -Z, so a handle due east gives -pi/2. Within (-pi, pi]; never -0. (Snapping counts from a drag's start: `turnedOnPlan`.)
 */
export function yawFromHandle(centre: PlanPoint, handle: PlanPoint): number {
  let yaw = yawToward(centre, handle)
  if (yaw <= -Math.PI) yaw += 2 * Math.PI
  if (yaw > Math.PI) yaw -= 2 * Math.PI
  return yaw === 0 ? 0 : yaw
}

/**
 * The scale bar for a zoom: the longest length of 1, 2 or 5 x 10^n metres that is drawn no longer than `maxPx`, and how long it is drawn.
 */
export function scaleBarLength(mpp: number, maxPx: number): { metres: number; px: number } {
  const limit = maxPx * mpp
  const exponent = Math.floor(Math.log10(limit))
  for (const m of [5, 2, 1]) {
    // Built as m x 10^n from integers, so 0.2 is 2 / 10 (not 2 * 0.1, which is 0.20000000000000004).
    const metres = exponent >= 0 ? m * 10 ** exponent : m / 10 ** -exponent
    if (metres <= limit * (1 + 1e-12)) return { metres, px: metres / mpp }
  }
  const metres = exponent >= 1 ? 10 ** (exponent - 1) : 1 / 10 ** (1 - exponent)
  return { metres, px: metres / mpp }
}

/** The closest pair of values of two intervals (their overlap's middle for both when they overlap). */
function nearest(aMin: number, aMax: number, bMin: number, bMax: number): [number, number] {
  if (aMax < bMin) return [aMax, bMin]
  if (bMax < aMin) return [aMin, bMax]
  const m = (Math.max(aMin, bMin) + Math.min(aMax, bMax)) / 2
  return [m, m]
}

/** How far apart two floor boxes are (0 when they overlap), and the nearest points of each. */
export function boxGap(a: FloorBox, b: FloorBox): { distance: number; from: PlanPoint; to: PlanPoint } {
  const [ax, bx] = nearest(a.minX, a.maxX, b.minX, b.maxX)
  const [az, bz] = nearest(a.minZ, a.maxZ, b.minZ, b.maxZ)
  return { distance: Math.hypot(bx - ax, bz - az), from: { x: ax, z: az }, to: { x: bx, z: bz } }
}

/** The floor box around some points. */
export function boxOfPoints(points: readonly PlanPoint[]): FloorBox {
  const box = { minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity }
  for (const p of points) {
    box.minX = Math.min(box.minX, p.x)
    box.maxX = Math.max(box.maxX, p.x)
    box.minZ = Math.min(box.minZ, p.z)
    box.maxZ = Math.max(box.maxZ, p.z)
  }
  return box
}

/** The convex hull of floor points (Andrew's monotone chain), without repeated or collinear points. */
export function convexHull(points: readonly PlanPoint[]): PlanPoint[] {
  const ps = [...points].sort((a, b) => a.x - b.x || a.z - b.z)
  if (ps.length < 3) return ps
  const cross = (o: PlanPoint, a: PlanPoint, b: PlanPoint) => (a.x - o.x) * (b.z - o.z) - (a.z - o.z) * (b.x - o.x)
  const lower: PlanPoint[] = []
  for (const p of ps) {
    while (lower.length >= 2 && cross(lower[lower.length - 2]!, lower[lower.length - 1]!, p) <= 0) lower.pop()
    lower.push(p)
  }
  const upper: PlanPoint[] = []
  for (let i = ps.length - 1; i >= 0; i--) {
    const p = ps[i]!
    while (upper.length >= 2 && cross(upper[upper.length - 2]!, upper[upper.length - 1]!, p) <= 0) upper.pop()
    upper.push(p)
  }
  lower.pop()
  upper.pop()
  return lower.concat(upper)
}

/**
 * The orthographic camera's frustum for a view drawn `width` by `height` CSS pixels, about the camera (which sits over the view's centre
 * looking straight down, its up towards -Z).
 */
export function planFrustum(v: PlanView, width: number, height: number): { left: number; right: number; top: number; bottom: number } {
  const hw = (width / 2) * v.metresPerPixel
  const hh = (height / 2) * v.metresPerPixel
  return { left: -hw, right: hw, top: hh, bottom: -hh }
}

/**
 * A camera's field of view on the plan: the ends of the wedge's two edges, `length` metres from `apex` along its heading (`yaw`) turned by
 * half the horizontal field of view `fov` (radians) to the camera's left and right.
 */
export function planWedge(apex: PlanPoint, yaw: number, fov: number, length: number): { left: PlanPoint; right: PlanPoint } {
  const l = directionOfYaw(yaw + fov / 2)
  const r = directionOfYaw(yaw - fov / 2)
  return { left: { x: apex.x + l.x * length, z: apex.z + l.z * length }, right: { x: apex.x + r.x * length, z: apex.z + r.z * length } }
}

/** How much a wheel turn zooms: each CSS pixel of wheel travel multiplies the metres per pixel by e^(this). */
export const WHEEL_ZOOM_PER_PX = 0.0015

/** The view after a wheel turn of `deltaPx` (CSS px; positive towards the user, zooming out) with the cursor at `at`, zoomed about the cursor. */
export function planViewForWheel(rect: Rect, v: PlanView, at: { x: number; y: number }, deltaPx: number): PlanView {
  return planViewAbout(rect, at, screenToPlan(v, rect, at), v.metresPerPixel * Math.exp(deltaPx * WHEEL_ZOOM_PER_PX))
}

/**
 * The view during a two-finger pinch that began with the fingers at `a0` and `b0` over `start` and has them now at `a` and `b`: zoomed by the
 * ratio of their spreads, and panned so the floor point under their first midpoint is under their midpoint now (a two-finger drag pans).
 */
export function planViewForPinch(rect: Rect, start: PlanView, a0: { x: number; y: number }, b0: { x: number; y: number }, a: { x: number; y: number }, b: { x: number; y: number }): PlanView {
  const spread0 = Math.hypot(b0.x - a0.x, b0.y - a0.y)
  const spread = Math.hypot(b.x - a.x, b.y - a.y)
  const mpp = spread0 > 0 && spread > 0 ? (start.metresPerPixel * spread0) / spread : start.metresPerPixel
  const world = screenToPlan(start, rect, { x: (a0.x + b0.x) / 2, y: (a0.y + b0.y) / 2 })
  return planViewAbout(rect, { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, world, mpp)
}

/** How a plan drag goes: Fine scales the pointer's travel by a tenth (`scale` keeps the drag's running scale per axis, so turning Fine on or off
 * mid-drag never jumps), and with `snapStep` (the move step, with Snap on) the change from the start goes in whole steps. */
export type PlanDragOptions = { snapStep: number | null; scale: { x: DragScaler; z: DragScaler }; fine: boolean }

/**
 * Where an object that was at floor point `start` goes when a drag on it travels from `from` to `to` (CSS px) at `mpp`: moved by the
 * travel (a tenth of it with Fine), in whole steps of `snapStep` from `start` when given (spec: fine transform 6; snapping counts from the
 * drag's start, not a world grid).
 */
export function movedOnPlan(start: PlanPoint, from: { x: number; y: number }, to: { x: number; y: number }, mpp: number, opts: PlanDragOptions): PlanPoint {
  const dx = opts.scale.x.apply((to.x - from.x) * mpp, opts.fine)
  const dz = opts.scale.z.apply((to.y - from.y) * mpp, opts.fine)
  if (opts.snapStep === null) return { x: start.x + dx, z: start.z + dz }
  return { x: snapRelative(start.x, dx, opts.snapStep), z: snapRelative(start.z, dz, opts.snapStep) }
}

/**
 * The rotate handle's turn (spec: fine transform 6): the angle `swept` (radians, counter-clockwise on the screen positive, as `angleTracker`
 * gives it) the finger has gone round the object since the press, 1:1 (a tenth with Fine, through the drag's running `scale`), in whole
 * steps of `snapStep` (radians, with Snap on) from the start. Seen from above (north up), counter-clockwise on the screen is a positive yaw.
 * `turn` is the change from `startYaw` (not wrapped: a turn past 180° reads as one); `yaw` is the new yaw, within (-pi, pi], never -0.
 */
export function turnedOnPlan(startYaw: number, swept: number, opts: { snapStep: number | null; scale: DragScaler; fine: boolean }): { yaw: number; turn: number } {
  const scaled = opts.scale.apply(swept, opts.fine)
  // Not `snapRelative`: its rounding to a micrometre would be 0.06 arc-seconds of noise here.
  const turn = opts.snapStep === null ? scaled : snapScalar(scaled, opts.snapStep)
  let yaw = startYaw + turn
  yaw -= 2 * Math.PI * Math.ceil((yaw - Math.PI) / (2 * Math.PI))
  return { yaw: yaw === 0 ? 0 : yaw, turn }
}

/** The floor box of a scene's bounds (centred on the origin): what the plan fits to when the scene is empty. */
export function boundsFloorBox(b: Bounds): FloorBox {
  return { minX: -b.width / 2, maxX: b.width / 2, minZ: -b.depth / 2, maxZ: b.depth / 2 }
}

/** Where the plan draws a scene's bounds in `rect`: the screen edges of the rectangle between their floor corners (CSS px). */
export function planBoundsRect(v: PlanView, rect: Rect, b: Bounds): { left: number; top: number; right: number; bottom: number } {
  const box = boundsFloorBox(b)
  const nw = planToScreen(v, rect, { x: box.minX, z: box.minZ })
  const se = planToScreen(v, rect, { x: box.maxX, z: box.maxZ })
  return { left: nw.x, top: nw.y, right: se.x, bottom: se.y }
}

/** How far each side of a diffusion frame's normal its light spreads on the plan (degrees). */
export const FAN_SPREAD_DEG = 60

/**
 * The softer fan a light spreads into beyond a diffusion frame (M3 Task 5c-2), as a polygon on the floor: the frame's edge from `a` to `b`,
 * then out from `b` at 60 degrees from the frame's normal `out` (unit, away from the light) for `length` metres, round an arc ahead of the
 * frame, and back in to `a` from 60 degrees the other side.
 */
export function diffusionFan(a: PlanPoint, b: PlanPoint, out: PlanPoint, length: number): PlanPoint[] {
  const along = Math.hypot(b.x - a.x, b.z - a.z) || 1
  // The frame's own direction from a to b, and the way out turned toward it (at b) or away from it (at a).
  const u = { x: (b.x - a.x) / along, z: (b.z - a.z) / along }
  const spread = (FAN_SPREAD_DEG * Math.PI) / 180
  const dir = (s: number) => ({ x: out.x * Math.cos(spread * s) + u.x * Math.sin(spread * s), z: out.z * Math.cos(spread * s) + u.z * Math.sin(spread * s) })
  const mid = { x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 }
  const arc: PlanPoint[] = []
  for (let i = 1; i < 6; i++) {
    const d = dir(1 - (2 * i) / 6)
    // From the nearer end of the frame (the middle for straight ahead).
    const from = i < 3 ? b : i > 3 ? a : mid
    arc.push({ x: from.x + d.x * length, z: from.z + d.z * length })
  }
  const db = dir(1)
  const da = dir(-1)
  return [{ ...a }, { ...b }, { x: b.x + db.x * length, z: b.z + db.z * length }, ...arc, { x: a.x + da.x * length, z: a.z + da.z * length }]
}
