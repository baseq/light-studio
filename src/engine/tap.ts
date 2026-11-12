/** A pointer that moved more than this many CSS pixels between down and up was an orbit, not a tap. */
export const TAP_SLOP_PX = 4

// Set when something in the scene (a node or the gizmo) has taken the current tap. Reset on the next pointer down.
let claimed = false

export const claimTap = () => {
  claimed = true
}
export const resetTapClaim = () => {
  claimed = false
}
export const tapClaimed = () => claimed

// Where the current pointer went down and came up, in client pixels; null before the first press and while it is down.
let downAt: { x: number; y: number } | null = null
let upAt: { x: number; y: number } | null = null

/** Records where a pointer went down on the canvas. */
export const notePointerDown = (x: number, y: number): void => {
  downAt = { x, y }
  upAt = null
}

/** Records where that pointer came up. */
export const notePointerUp = (x: number, y: number): void => {
  upAt = { x, y }
}

/**
 * True when the click that follows ends a tap: the pointer moved at most `TAP_SLOP_PX` between going down and coming up, measured exactly.
 * The click's own position cannot be used: react-three-fiber's `delta` is rounded (a 4.2 px move reads as 4), a mouse click's position is
 * rounded to whole pixels, and the click after a touch is reported where the touch began.
 */
export const isTap = (): boolean => downAt !== null && upAt !== null && Math.hypot(upAt.x - downAt.x, upAt.y - downAt.y) <= TAP_SLOP_PX
