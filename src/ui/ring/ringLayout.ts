/**
 * One action on a ring. `icon` is a name for later use; the label is the item's accessible name. `on`, when given, makes the item a
 * setting that shows whether it is on (a view that is showing, a toggle that is set).
 */
export type RingItem = { id: string; label: string; icon?: string; disabled?: boolean; on?: boolean }

type Point = { x: number; y: number }
type Area = { x: number; y: number; width: number; height: number }

/** How far beyond the item centres a ring reaches: half an item and a little room. */
export const RING_MARGIN_PX = 32

/** `v` held inside [lo, hi]; the middle of the range when it is empty (the area is too small for the ring). */
const clampInto = (v: number, lo: number, hi: number) => (lo > hi ? (lo + hi) / 2 : Math.min(hi, Math.max(lo, v)))

/**
 * Where a ring of `count` items opened at `centre` goes: the centre, moved inwards so a circle of `radius + RING_MARGIN_PX` lies inside
 * `area` (centred in an area too small for it), and the item centres at `radius` from it, evenly spaced clockwise on the page from 12 o'clock.
 */
export function ringLayout(count: number, centre: Point, area: Area, radius: number): { centre: Point; positions: Point[] } {
  const reach = radius + RING_MARGIN_PX
  const c = {
    x: clampInto(centre.x, area.x + reach, area.x + area.width - reach),
    y: clampInto(centre.y, area.y + reach, area.y + area.height - reach),
  }
  const positions: Point[] = []
  for (let i = 0; i < count; i++) {
    const a = -Math.PI / 2 + (2 * Math.PI * i) / count
    positions.push({ x: c.x + radius * Math.cos(a), y: c.y + radius * Math.sin(a) })
  }
  return { centre: c, positions }
}
