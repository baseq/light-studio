import * as THREE from 'three'
import { angleTracker, dragScaler, snapRelative, TURN_GAIN, type AngleTracker, type DragChange, type DragScaler } from '../core/math/fineDrag'

type Point = { x: number; y: number }
type Mode = 'translate' | 'rotate' | 'scale'

export interface FineDragContext {
  /** The pointer in editor-view pixels (the one given to three). */
  pointerPx: Point
  fine: boolean
  snap: boolean
  /** The move step (metres) and the turn step (radians) Snap goes in. */
  moveStep: number
  turnStepRad: number
  /** The handle being dragged, as three names it ('X', 'Y', 'Z', 'E', 'XYZE', 'XY', …). */
  axis: string | null
  /** The ring's axis in world space (for 'E', the eye); unused for the trackball. */
  rotationAxisWorld: THREE.Vector3
  /** From the object towards the camera, in world space (three's `eye`). */
  eyeWorld: THREE.Vector3
}

/**
 * Fine, Snap and the swept-angle turn for one gizmo (spec: fine moves and turns). three-stdlib's TransformControls applies its raw change
 * (with no snapping of its own); `update` then rewrites it:
 *
 * - a move: per world axis (the gizmo drags in world space), the change from the start scaled by Fine (re-based when Fine changes
 *   mid-drag), then snapped in steps from the start;
 * - a ring's turn: the angle the pointer sweeps around the object's centre on screen (counter-clockwise positive, turned to the ring's
 *   axis by which side the eye is on), scaled by Fine and snapped in steps from the start, about the ring's world axis;
 * - the trackball (XYZE): three's own turn, its angle scaled by Fine, never snapped;
 * - a scale: left as three set it.
 */
export interface FineDrag {
  start(object: THREE.Object3D, mode: Mode, pointerPx: Point, objectCentrePx: Point): void
  /** After three has applied its raw change to `object`: rewrites the object's position (translate) or quaternion (rotate) and returns the readout change. */
  update(object: THREE.Object3D, ctx: FineDragContext): DragChange | null
  /**
   * A move's change from the start as the object is now, in world space (after anything that moved it since `update`: the scene's bounds,
   * for one), for the readout; null outside a move.
   */
  movedSoFar(object: THREE.Object3D): DragChange | null
  end(): void
}

type Drag = {
  mode: Mode
  /** The start position in world space. */
  world: THREE.Vector3
  quaternion: THREE.Quaternion
  axes: [DragScaler, DragScaler, DragScaler]
  turn: DragScaler
  tracker: AngleTracker
}

const KEYS = ['x', 'y', 'z'] as const

const axisInParent = new THREE.Vector3()
const parentQuaternion = new THREE.Quaternion()
const turn = new THREE.Quaternion()
const delta = new THREE.Quaternion()
const startInverse = new THREE.Quaternion()
const deltaAxis = new THREE.Vector3()
const worldNow = new THREE.Vector3()
const worldTarget = new THREE.Vector3()

/** World-space differences below this are float noise from the parent's transform, not a move. */
const NOISE_M = 1e-9

/** A position in `object`'s parent's space, in world space. */
function toWorld(object: THREE.Object3D, local: THREE.Vector3, out: THREE.Vector3): THREE.Vector3 {
  out.copy(local)
  if (object.parent) {
    object.parent.updateWorldMatrix(true, false)
    object.parent.localToWorld(out)
  }
  return out
}

/** The change from `start` (world) to where the object is now (world), each axis's float noise taken as none. */
function changeFrom(object: THREE.Object3D, start: THREE.Vector3): DragChange {
  const now = toWorld(object, object.position, worldNow)
  const d = (k: 'x' | 'y' | 'z') => (Math.abs(now[k] - start[k]) < NOISE_M ? 0 : now[k] - start[k])
  return { kind: 'move', delta: { x: d('x'), y: d('y'), z: d('z') } }
}

export function fineDrag(): FineDrag {
  let drag: Drag | null = null

  function move(d: Drag, object: THREE.Object3D, ctx: FineDragContext): DragChange {
    // In world space, as the gizmo drags: under a turned parent, a world-X drag stays on world X and snaps along it.
    const now = toWorld(object, object.position, worldNow)
    const target = worldTarget.copy(d.world)
    KEYS.forEach((k, i) => {
      const raw = Math.abs(now[k] - d.world[k]) < NOISE_M ? 0 : now[k] - d.world[k]
      const scaled = d.axes[i]!.apply(raw, ctx.fine)
      // An axis the drag has not changed stays exactly where it was (snapping it would round it).
      if (raw === 0 && scaled === 0) return
      target[k] = snapRelative(d.world[k], scaled, ctx.snap ? ctx.moveStep : null)
    })
    if (object.parent) object.parent.worldToLocal(object.position.copy(target))
    else object.position.copy(target)
    return changeFrom(object, d.world)
  }

  function rotate(d: Drag, object: THREE.Object3D, ctx: FineDragContext): DragChange {
    if (ctx.axis === 'XYZE') {
      // three's trackball turn, as the change from the start (shortest way), with its angle scaled by Fine. Approximate by design: the
      // angle is a size (always ≥ 0, so the readout shows "+"), since the turn's axis wanders with the pointer and has no fixed sense; and
      // Fine re-bases that size only, so toggling it mid-drag can shift the turn a little while three's axis keeps changing.
      delta.copy(object.quaternion).multiply(startInverse.copy(d.quaternion).invert())
      if (delta.w < 0) delta.set(-delta.x, -delta.y, -delta.z, -delta.w)
      const raw = 2 * Math.acos(Math.min(1, delta.w))
      const s = Math.sqrt(Math.max(0, 1 - delta.w * delta.w))
      if (s < 1e-9) deltaAxis.set(1, 0, 0)
      else deltaAxis.set(delta.x / s, delta.y / s, delta.z / s)
      const radians = d.turn.apply(raw, ctx.fine)
      object.quaternion.copy(turn.setFromAxisAngle(deltaAxis, radians)).multiply(d.quaternion).normalize()
      return { kind: 'turn', radians }
    }
    // Counter-clockwise on screen is counter-clockwise seen from the eye: about the axis when it points towards the eye, else against it.
    const side = ctx.rotationAxisWorld.dot(ctx.eyeWorld) >= 0 ? 1 : -1
    const raw = d.tracker.move(ctx.pointerPx) * TURN_GAIN * side
    const radians = snapRelative(0, d.turn.apply(raw, ctx.fine), ctx.snap ? ctx.turnStepRad : null)
    // About the world axis, as seen in the object's parent's space: premultiplied, so the start's turn is kept.
    axisInParent.copy(ctx.rotationAxisWorld)
    if (object.parent) {
      object.parent.updateWorldMatrix(true, false)
      object.parent.getWorldQuaternion(parentQuaternion)
      axisInParent.applyQuaternion(parentQuaternion.invert())
    }
    object.quaternion.copy(turn.setFromAxisAngle(axisInParent.normalize(), radians)).multiply(d.quaternion).normalize()
    return { kind: 'turn', radians }
  }

  return {
    start(object, mode, pointerPx, objectCentrePx) {
      drag = {
        mode,
        world: toWorld(object, object.position, new THREE.Vector3()),
        quaternion: object.quaternion.clone(),
        axes: [dragScaler(), dragScaler(), dragScaler()],
        turn: dragScaler(),
        tracker: angleTracker(objectCentrePx, pointerPx),
      }
    },
    update(object, ctx) {
      const d = drag
      if (!d || d.mode === 'scale') return null
      const change = d.mode === 'translate' ? move(d, object, ctx) : rotate(d, object, ctx)
      object.updateMatrixWorld()
      return change
    },
    movedSoFar(object) {
      return drag && drag.mode === 'translate' ? changeFrom(object, drag.world) : null
    },
    end() {
      drag = null
    },
  }
}
