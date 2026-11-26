/**
 * The viewport renders on demand (`frameloop="demand"`): react-three-fiber asks for a frame itself when it applies a prop, and drei's
 * transform controls ask while they move. Anything else that changes what is drawn (an imperative mutation, a store change the scene
 * reads, a shadow redraw) has to ask too, through `requestFrame`.
 *
 * Why a frame was asked for decides whether the camera view is drawn again: a frame is taken as possibly changing what the camera sees
 * unless every request for it came from an editor-only source (`requestEditorFrame`: the editor view's orbit controls, the viewer's
 * exposure). Every other request (`requestFrame`, react-three-fiber's `invalidate`, which FrameRequester routes through
 * `markCameraViewDirty`, or a frame nobody recorded asking for) marks the camera view to be drawn again.
 *
 * One gap, by design of react-three-fiber: after applying a prop it calls `invalidate` only when no frame is pending
 * (`invalidateInstance` checks `internal.frames === 0`). A prop committed while an editor-only frame is pending therefore marks nothing,
 * and that frame presents the kept camera image. Nothing in the app hits this: every scene prop comes from a store that FrameRequester
 * watches (the document, the editor state, the object registry), and everything else that changes the scene (assets and models finishing,
 * clay, the environment, shadow refits) calls `requestFrame` itself. The rule that keeps it so: **a component that changes a scene prop
 * from its own state must call `requestFrame()`**. No generic guard is cheap enough to be worth it: react-three-fiber offers no hook on its
 * prop commits, and comparing object matrices or material versions on every orbit frame would still miss colour and intensity props.
 * Pinned by a test in ViewLayout.test.tsx.
 */
let invalidator: (() => void) | null = null
let cameraDirty = true
let editorRequested = false

/** Set by the component inside the canvas that holds the renderer's `invalidate`; null when there is no canvas. */
export function setFrameInvalidator(fn: (() => void) | null): void {
  invalidator = fn
}

/** Asks for one more frame (many requests before it arrives still make one); the camera view is drawn again in it. */
export function requestFrame(): void {
  cameraDirty = true
  invalidator?.()
}

/** Marks the camera view to be drawn again in the next frame (for a frame asked for some other way). */
export function markCameraViewDirty(): void {
  cameraDirty = true
}

/**
 * Asks for a frame for a change only the editor view shows (the editor camera moved): if nothing else asks before it, the camera view
 * presents the image it kept instead of drawing the scene again. Only for sources that cannot change anything the camera sees.
 */
export function requestEditorFrame(): void {
  editorRequested = true
  invalidator?.()
}

/**
 * Called once at the start of every frame: whether the camera view may present its kept image (true only when the frame was asked for by
 * editor-only sources alone). Requests made from then on count for the next frame.
 */
export function takeFrameCause(): boolean {
  const keep = editorRequested && !cameraDirty
  editorRequested = false
  cameraDirty = false
  return keep
}
