import type { LegendSize } from '../../core/view/viewRects'
import { requestFrame } from '../frames'

/**
 * The room the false-colour legend's content needs (CSS px), as the legend measures it in the page: the strip's height at the camera view's
 * width, and the column's size. The view renderer leaves that room beside or under the gate. Null until measured (a fallback size is used).
 */
let room: LegendSize | null = null

export function legendRoom(): LegendSize | null {
  return room
}

/** Called by the legend when its measured size changes; asks for a frame only then (the rectangles depend on it while false colour is shown). */
export function setLegendRoom(next: LegendSize | null): void {
  const same =
    room === next ||
    (room !== null && next !== null && room.strip === next.strip && room.side.width === next.side.width && room.side.height === next.side.height)
  if (same) return
  room = next
  requestFrame()
}
