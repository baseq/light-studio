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
