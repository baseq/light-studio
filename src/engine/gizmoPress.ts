import { nearMissProbes } from './gizmoPickers'

type Pointer = { x: number; y: number; button: number }

/** What `orientPlaneBeforePress` needs of three-stdlib's TransformControls (`pointerDown` is private in its typings). */
type PressableControls = { updateMatrixWorld: () => void }

const oriented = new WeakSet<object>()

/**
 * Makes three-stdlib's TransformControls start a drag from where the press is on the drag plane for the handle pressed.
 *
 * The control takes a drag's start point on a plane that only a frame orients for the current handle (the plane's `updateMatrixWorld`, run
 * by the render). A mouse hovers a handle before pressing it, and with a frame between the two the plane is ready. A finger does not
 * hover: the control's own pointerdown listener picks the handle and takes the start point in one go, on the plane as the last frame left
 * it, which faces the camera on a gizmo not yet dragged, or lies along the previous drag's handle (three-stdlib keeps it when no handle is
 * picked). The first move, after a frame, uses the right plane, so the drag landed off by a constant: a fifth of a metre on a half-metre
 * move. The same happens to a mouse press with no hover before it. Rendering on demand changes nothing here: a continuously rendering app
 * has no frame between a press's pick and its start point either.
 *
 * So before the control takes the start point (after it has picked the handle), its matrices, the plane's included, are brought up to
 * date as a frame would bring them. Nothing is rendered.
 */
export function orientPlaneBeforePress(controls: PressableControls): void {
  if (oriented.has(controls)) return
  oriented.add(controls)
  // three-stdlib's onPointerDown calls `this.pointerHover(...)` then `this.pointerDown(...)`, both looked up on the instance at the time.
  const c = controls as PressableControls & { pointerDown: (pointer: Pointer) => void }
  const pointerDown = c.pointerDown
  c.pointerDown = (pointer) => {
    c.updateMatrixWorld()
    pointerDown(pointer)
  }
}

/** What `grabNearMiss` needs of three-stdlib's TransformControls (private or untyped in its typings). */
type NearMissControls = {
  axis: string | null
  dragging: boolean
  object: object | undefined
  getPointer: (event: PointerEvent) => Pointer
  pointerHover: (pointer: Pointer) => void
  pointerDown: (pointer: Pointer) => void
  pointerUp: (pointer: Pointer) => void
}

export type NearMiss = {
  /**
   * Where the gizmo's pointer is moved on the page (CSS px), read by the control's `getPointer` (see `editorGizmoPointer`): zero, except
   * through a drag a near-miss press started, where it is the offset that put the press on its handle.
   */
  offset: { dx: number; dy: number }
  /** How far from the press to look for a handle (CSS px), for the press's pointer type. */
  radiusPx: (pointerType: string) => number
  /**
   * Told of a press of another button (a right-click, which opens a ring) where a left press would grab a handle. three-stdlib ignores such
   * a press, so its `onMouseDown` never comes.
   */
  onOtherButton?: () => void
}

const nearMissState = new WeakMap<object, { nearMiss: NearMiss; event: PointerEvent | null; getPointer: NearMissControls['getPointer'] | null }>()

/**
 * A press that hits no handle of three-stdlib's TransformControls grabs the nearest one within `radiusPx` (spec 4): the control's own pick
 * is run again at `nearMissProbes` offsets around the press, nearest first, until one picks a handle. The drag then starts there, and the
 * offset is kept for the rest of the drag, so the handle stays under the finger's relative motion; the gizmo's pointer, as given to three
 * and as recorded (the swept angle, the readout), carries it. If none picks a handle, the press is left as it was.
 *
 * Only a primary press searches: a second finger down (a pinch) is never pulled onto a handle. Call after the control's `getPointer` is
 * set and after `orientPlaneBeforePress` (this runs first and hands it the pointer found). Calling again updates `nearMiss`.
 */
export function grabNearMiss(controls: object, nearMiss: NearMiss): void {
  const c = controls as NearMissControls
  const known = nearMissState.get(c)
  const state = known ?? { nearMiss, event: null, getPointer: null }
  state.nearMiss = nearMiss
  // The search re-reads the press's event: kept as the control computes its pointer (it does for every press, before picking).
  if (c.getPointer !== state.getPointer) {
    const getPointer = c.getPointer
    state.getPointer = (event) => {
      state.event = event
      return getPointer(event)
    }
    c.getPointer = state.getPointer
  }
  if (known) return
  nearMissState.set(c, state)
  const zero = () => {
    state.nearMiss.offset.dx = 0
    state.nearMiss.offset.dy = 0
  }
  const pointerDown = c.pointerDown
  c.pointerDown = (pointer) => {
    if (c.dragging) return pointerDown(pointer)
    zero()
    const event = state.event
    if (c.axis === null && c.object !== undefined && pointer.button === 0 && event && event.isPrimary !== false) {
      pointer = probe(event) ?? pointer
    }
    if (pointer.button > 0 && c.object !== undefined && event) {
      const on = c.axis !== null || probe(event) !== null
      // The search moved the pointer and the hover: put back, since nothing is grabbed.
      zero()
      c.pointerHover(c.getPointer(event))
      if (on) state.nearMiss.onOtherButton?.()
    }
    pointerDown(pointer)
  }
  /** The pointer, moved onto the nearest handle, that picked it; null (and the pointer recorded as it was) when none is near. */
  const probe = (event: PointerEvent): Pointer | null => {
    for (const { dx, dy } of nearMissProbes(state.nearMiss.radiusPx(event.pointerType)).slice(1)) {
      state.nearMiss.offset.dx = dx
      state.nearMiss.offset.dy = dy
      const moved = c.getPointer(event)
      c.pointerHover(moved)
      if (c.axis !== null) return moved
    }
    zero()
    c.getPointer(event)
    return null
  }
  const pointerUp = c.pointerUp
  c.pointerUp = (pointer) => {
    pointerUp(pointer)
    if (!c.dragging) zero()
  }
}
