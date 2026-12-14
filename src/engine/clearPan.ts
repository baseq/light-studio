import * as THREE from 'three'
import { requestEditorFrame } from './frames'

/**
 * How far inside the free area (CSS px) a selected object's centre must be to need no pan: the smallest gizmo's reach and a little
 * (portrait-sheet design, UX review m8).
 */
export const CLEAR_MARGIN_PX = 48

type Rect = { x: number; y: number; width: number; height: number }
type Point = { x: number; y: number }

/**
 * The page shift (CSS px, from where the centre is drawn to where it should be: positive dx left, positive dy up) that brings `centre` to
 * the middle of `free`, or null when it lies inside `free` shrunk by CLEAR_MARGIN_PX, `free` is too small for that, or the centre is not a
 * number.
 */
export function clearShiftPx(centre: Point, free: Rect): { dx: number; dy: number } | null {
  if (!Number.isFinite(centre.x) || !Number.isFinite(centre.y)) return null
  const m = CLEAR_MARGIN_PX
  // Too small to hold a centre (an editor view the sheet covers): no pan would help.
  if (free.width < 2 * m || free.height < 2 * m) return null
  const inside = centre.x >= free.x + m && centre.x <= free.x + free.width - m && centre.y >= free.y + m && centre.y <= free.y + free.height - m
  if (inside) return null
  return { dx: centre.x - (free.x + free.width / 2), dy: centre.y - (free.y + free.height / 2) }
}

const right = new THREE.Vector3()
const up = new THREE.Vector3()
const forward = new THREE.Vector3()
const toObject = new THREE.Vector3()

/**
 * The move of `camera` (world units, in its own plane: no change of depth, so no zoom) that draws the point `world` `shift.dx` px further
 * left and `shift.dy` px further up, in a view `viewHeightPx` CSS px tall. Moved with the orbit's target, it is a pan.
 */
export function cameraShiftFor(camera: THREE.Camera, world: THREE.Vector3, shift: { dx: number; dy: number }, viewHeightPx: number): THREE.Vector3 {
  camera.updateMatrixWorld()
  right.setFromMatrixColumn(camera.matrixWorld, 0).normalize()
  up.setFromMatrixColumn(camera.matrixWorld, 1).normalize()
  let worldPerPx: number
  const ortho = camera as THREE.OrthographicCamera
  if (ortho.isOrthographicCamera) {
    worldPerPx = (ortho.top - ortho.bottom) / (ortho.zoom * viewHeightPx)
  } else {
    const cam = camera as THREE.PerspectiveCamera
    camera.getWorldDirection(forward)
    const depth = toObject.copy(world).sub(new THREE.Vector3().setFromMatrixPosition(camera.matrixWorld)).dot(forward)
    worldPerPx = (2 * depth * Math.tan((Math.PI * cam.fov) / 360)) / (cam.zoom * viewHeightPx)
  }
  return new THREE.Vector3().addScaledVector(right, shift.dx * worldPerPx).addScaledVector(up, -shift.dy * worldPerPx)
}

/** The once-per-selection rule: a selection may pan on the first frame the bottom sheet is open while it is selected. */
export class PanOnce {
  private seen: string | null = null
  private handled: string | null = null

  /** Whether `selectedId` is due its pan now. A change of selection (to nothing included) starts again. */
  due(selectedId: string | null, sheetOpen: boolean): boolean {
    if (selectedId !== this.seen) {
      this.seen = selectedId
      this.handled = null
    }
    return selectedId !== null && sheetOpen && this.handled !== selectedId
  }

  /** `selectedId` had its chance: no more pans until it is selected anew. */
  done(selectedId: string): void {
    this.handled = selectedId
  }
}

/** How long the pan clear of the sheet takes (ms): the sheet's own slide in (old minor F3: it was one frame's jump). */
export const PAN_GLIDE_MS = 200

/** Ease out (cubic): fast at first, settling at the end. */
const easeOut = (t: number) => 1 - (1 - t) ** 3

/**
 * A pan spread over `durationMs` from `startMs`, easing out: each frame's `step(nowMs)` is the part of `move` to apply then (world units),
 * null once it is done or stopped. A duration of 0 (reduced motion asked for) moves the whole way on the first step.
 */
export class PanGlide {
  private applied = 0
  private stopped = false
  private readonly move: THREE.Vector3
  private readonly startMs: number
  private readonly durationMs: number

  constructor(move: THREE.Vector3, startMs: number, durationMs = PAN_GLIDE_MS) {
    this.move = move.clone()
    this.startMs = startMs
    this.durationMs = durationMs
  }

  /** Whether it has moved the whole way, or was stopped. */
  get done(): boolean {
    return this.stopped || this.applied >= 1
  }

  step(nowMs: number): THREE.Vector3 | null {
    if (this.done) return null
    const t = this.durationMs <= 0 ? 1 : Math.min(1, Math.max(0, (nowMs - this.startMs) / this.durationMs))
    const share = Math.max(this.applied, t >= 1 ? 1 : easeOut(t))
    const part = this.move.clone().multiplyScalar(share - this.applied)
    this.applied = share
    return part
  }

  /** Stops where it is (the person took the view, or the selection changed). */
  stop(): void {
    this.stopped = true
  }
}

/** A glide under way, and the selection it pans for. */
export type ActiveGlide = { id: string; glide: PanGlide }

/**
 * One frame of `active` (null: none): its part of the move applied to the orbit's camera and target together, and an editor-only frame
 * asked for while it is under way (it moves only the editor camera: the camera view keeps its image, round F review). It stops where it is
 * when the selection is no longer `active.id` or the view is the plan. Returns the glide still under way, or null.
 */
export function advanceGlide(
  active: ActiveGlide | null,
  selectedId: string | null,
  inPlan: boolean,
  orbit: { object: THREE.Camera; target: THREE.Vector3; update(): unknown } | null,
  nowMs: number,
): ActiveGlide | null {
  if (!active) return null
  if (active.id !== selectedId || inPlan || !orbit) {
    active.glide.stop()
    return null
  }
  const part = active.glide.step(nowMs)
  if (part) {
    orbit.object.position.add(part)
    orbit.target.add(part)
    orbit.update()
  }
  if (active.glide.done) return null
  requestEditorFrame()
  return active
}
