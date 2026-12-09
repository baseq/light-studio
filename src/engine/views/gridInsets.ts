import type { GridInsets } from '../../core/view/viewRects'
import { requestFrame } from '../frames'

/**
 * The visible scene area the camera grid fits in (M3 Task 6, ruling R6-3): how much of the canvas the stage screen covers from each edge
 * (its top bar, an open drawer), set by the screen the way it sets the plan's fit insets. Null: nothing covers the canvas (before the
 * screen sets them). A change asks for a frame, which lays the grid out again (the drawer opening is otherwise DOM-only).
 */
let insets: GridInsets | null = null

export function setCameraGridInsets(next: GridInsets | null): void {
  const same = next === null || insets === null ? next === insets : next.top === insets.top && next.right === insets.right && next.bottom === insets.bottom && next.left === insets.left && next.controls === insets.controls
  if (same) return
  insets = next
  requestFrame()
}

export const cameraGridInsets = (): GridInsets | null => insets
