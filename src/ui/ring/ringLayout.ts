/**
 * One action on a ring. `icon` is a name for later use; the label is the item's accessible name. `on`, when given, makes the item a
 * setting that shows whether it is on (a view that is showing, a toggle that is set). `reason` says why a disabled item is not offered; the
 * ring shows it.
 */
export type RingItem = { id: string; label: string; icon?: string; disabled?: boolean; on?: boolean; reason?: string }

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

/** How far the "+" button's ring keeps from the button: its edge, and so every item, at least this far from the button. */
export const BUTTON_RING_CLEARANCE_PX = 16

/** The shortest distance from a point to a rectangle (0 inside it). */
function distanceToRect(p: Point, r: Area): number {
  return Math.hypot(Math.max(r.x - p.x, 0, p.x - (r.x + r.width)), Math.max(r.y - p.y, 0, p.y - (r.y + r.height)))
}

/** Where the ring tries to go from the button, in order: up and to the left, straight up, straight left (unit directions). */
const BESIDE = [
  { x: -Math.SQRT1_2, y: -Math.SQRT1_2 },
  { x: 0, y: -1 },
  { x: -1, y: 0 },
]

/**
 * The centre of the ring a button opens (the "+" button), beside the button rather than on it: the nearest point, going up and to the
 * left from the button's centre (else straight up, else straight left), at which the ring, moved inside `area` as `ringLayout` moves it,
 * keeps its whole circle (`radius + RING_MARGIN_PX`, so every item too) `BUTTON_RING_CLEARANCE_PX` clear of the button. Where no direction
 * allows that, the placement that keeps furthest from the button. The result is a centre `ringLayout` leaves where it is.
 */
export function ringBesideButton(count: number, radius: number, button: Area, area: Area): Point {
  const want = radius + RING_MARGIN_PX + BUTTON_RING_CLEARANCE_PX
  const from = { x: button.x + button.width / 2, y: button.y + button.height / 2 }
  const reachLimit = want + Math.hypot(button.width, button.height) + Math.hypot(area.width, area.height)
  let best: { centre: Point; clear: number } | null = null
  for (const dir of BESIDE) {
    for (let d = 0; d <= reachLimit; d += 2) {
      const centre = ringLayout(count, { x: from.x + dir.x * d, y: from.y + dir.y * d }, area, radius).centre
      const clear = distanceToRect(centre, button)
      if (clear >= want) return centre
      if (!best || clear > best.clear) best = { centre, clear }
    }
  }
  return best!.centre
}
