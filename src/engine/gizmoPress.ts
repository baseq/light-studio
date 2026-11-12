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
