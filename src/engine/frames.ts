/**
 * The viewport renders on demand (`frameloop="demand"`): react-three-fiber asks for a frame itself when it applies a prop, and drei's
 * orbit and transform controls ask while they move. Anything else that changes what is drawn (an imperative mutation, a store change
 * the scene reads, a shadow redraw) has to ask too, through `requestFrame`.
 */
let invalidator: (() => void) | null = null

/** Set by the component inside the canvas that holds the renderer's `invalidate`; null when there is no canvas. */
export function setFrameInvalidator(fn: (() => void) | null): void {
  invalidator = fn
}

/** Asks for one more frame (many requests before it arrives still make one). */
export function requestFrame(): void {
  invalidator?.()
}
