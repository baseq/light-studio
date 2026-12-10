/**
 * Where the plan's labels go so they never print over each other (plan-labels design, UX review m9). Pure: page-free boxes in the overlay's
 * own pixels.
 */

export type Box = { x: number; y: number; width: number; height: number }
/** A place a label may be drawn: its anchor point (`y` the text's baseline, as an SVG text's) and which end of the text sits on it. */
export type LabelSpot = { x: number; y: number; anchor: 'start' | 'middle' | 'end' }
/**
 * A label to place: its spots in order of preference, the object it belongs to (`owner`: it may cover that object's own symbol), and whether
 * it is kept (the selection's: never left out, at its first spot when none is free).
 */
export type LabelRequest = { key: string; owner: string; text: string; spots: LabelSpot[]; keep: boolean }
/** An object's symbol on the plan, which other objects' labels keep clear of. */
export type SymbolBox = { owner: string; box: Box }

/** About how wide a label's character is drawn (CSS px at 12 px, semibold): enough to tell whether labels meet. */
export const LABEL_CHAR_PX = 7.2
/** How high a label's box is: a 12 px line and its halo. */
export const LABEL_HEIGHT_PX = 15
/** How far below the baseline the box reaches (descenders and the halo). */
const BELOW_BASELINE_PX = 4
/** The least room kept between two labels (CSS px); a label may touch a symbol's edge (a name sits just outside its own). */
const GAP_PX = 2

/** The box a label covers drawn at `spot`. */
export function labelBox(spot: LabelSpot, text: string): Box {
  const width = text.length * LABEL_CHAR_PX
  const x = spot.anchor === 'start' ? spot.x : spot.anchor === 'end' ? spot.x - width : spot.x - width / 2
  return { x, y: spot.y + BELOW_BASELINE_PX - LABEL_HEIGHT_PX, width, height: LABEL_HEIGHT_PX }
}

const overlap = (a: Box, b: Box, gap: number) => a.x < b.x + b.width + gap && b.x < a.x + a.width + gap && a.y < b.y + b.height + gap && b.y < a.y + a.height + gap

/**
 * Places the labels in the order given (most important first): each at its first spot that covers no label already placed and no other
 * object's symbol; a label with no such spot is left out (null), unless it is kept (then at its first spot).
 */
export function placeLabels(requests: readonly LabelRequest[], symbols: readonly SymbolBox[]): Map<string, LabelSpot | null> {
  const placed: Box[] = []
  const out = new Map<string, LabelSpot | null>()
  for (const r of requests) {
    const free = r.spots.find((s) => {
      const b = labelBox(s, r.text)
      return !placed.some((p) => overlap(p, b, GAP_PX)) && !symbols.some((o) => o.owner !== r.owner && overlap(o.box, b, 0))
    })
    const at = free ?? (r.keep ? (r.spots[0] ?? null) : null)
    out.set(r.key, at)
    if (at) placed.push(labelBox(at, r.text))
  }
  return out
}
