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
 * - a move: per axis, the change from the start scaled by Fine (re-based when Fine changes mid-drag), then snapped in steps from the start;
 * - a ring's turn: the angle the pointer sweeps around the object's centre on screen (counter-clockwise positive, turned to the ring's
 *   axis by which side the eye is on), scaled by Fine and snapped in steps from the start, about the ring's world axis;
 * - the trackball (XYZE): three's own turn, its angle scaled by Fine, never snapped;
 * - a scale: left as three set it.
 */
export interface FineDrag {
  start(object: THREE.Object3D, mode: Mode, pointerPx: Point, objectCentrePx: Point): void
  /** After three has applied its raw change to `object`: rewrites the object's position (translate) or quaternion (rotate) and returns the readout change. */
  update(object: THREE.Object3D, ctx: FineDragContext): DragChange | null
  end(): void
}

type Drag = {
  mode: Mode
  position: THREE.Vector3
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

export function fineDrag(): FineDrag {
  let drag: Drag | null = null

  function move(d: Drag, object: THREE.Object3D, ctx: FineDragContext): DragChange {
    const out = { x: 0, y: 0, z: 0 }
    KEYS.forEach((k, i) => {
      const raw = object.position[k] - d.position[k]
      const scaled = d.axes[i]!.apply(raw, ctx.fine)
      // An axis the drag has not changed stays exactly where it was (snapping it would round it).
      if (raw === 0 && scaled === 0) {
        object.position[k] = d.position[k]
        return
      }
      object.position[k] = snapRelative(d.position[k], scaled, ctx.snap ? ctx.moveStep : null)
      out[k] = object.position[k] - d.position[k]
    })
    return { kind: 'move', delta: out }
  }

  function rotate(d: Drag, object: THREE.Object3D, ctx: FineDragContext): DragChange {
    if (ctx.axis === 'XYZE') {
      // three's trackball turn, as the change from the start (shortest way), with its angle scaled by Fine.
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
        position: object.position.clone(),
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
    end() {
      drag = null
    },
  }
}
