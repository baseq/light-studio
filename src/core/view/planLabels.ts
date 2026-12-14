/**
 * Where the plan's labels go so they never print over each other (plan-labels design, UX review m9). Pure: page-free boxes in the overlay's
 * own pixels.
 */

export type Box = { x: number; y: number; width: number; height: number }
/**
 * A place a label may be drawn: its anchor point (`y` the text's baseline, as an SVG text's), which end of the text sits on it, and its
 * slot (`right`, `below`...: how a label finds its place again from one drawing to the next, as its object moves).
 */
export type LabelSpot = { x: number; y: number; anchor: 'start' | 'middle' | 'end'; slot?: string }
/**
 * A label to place: its spots in order of preference, the object it belongs to (`owner`: it may cover that object's own symbol), and whether
 * it is kept (the selection's: never left out, at its first spot when none is free).
 */
export type LabelRequest = { key: string; owner: string; text: string; spots: LabelSpot[]; keep: boolean }
/** An object's symbol on the plan, which other objects' labels keep clear of. */
export type SymbolBox = { owner: string; box: Box }

/**
 * About how wide characters are drawn at 12 px, semibold (CSS px), by kind: a little wide rather than narrow, so labels that would meet
 * are seen to (old minor F1: one width for every character let a name in capitals run over its neighbour).
 */
const CHAR_PX = { narrow: 4, space: 4, lower: 7.2, digit: 7.4, upper: 8.8, round: 9.6, widest: 11.6 } as const
/** Capitals drawn round, wider than the others (round F review: "DOOR" ran past an 8.6 px estimate). */
const ROUND = new Set('OCDGHNQU')
const NARROW = new Set("iljtfrI.,:;'!|()[]")
const WIDEST = new Set('MWmw@%')

/** About how wide `text` is drawn as a label (CSS px). */
export function labelTextPx(text: string): number {
  let w = 0
  for (const c of text) {
    if (c === ' ') w += CHAR_PX.space
    else if (NARROW.has(c)) w += CHAR_PX.narrow
    else if (WIDEST.has(c)) w += CHAR_PX.widest
    else if (c >= '0' && c <= '9') w += CHAR_PX.digit
    else if (ROUND.has(c)) w += CHAR_PX.round
    else if (c !== c.toLowerCase()) w += CHAR_PX.upper
    else w += CHAR_PX.lower
  }
  return w
}
/** How high a label's box is: a 12 px line and its halo. */
export const LABEL_HEIGHT_PX = 15
/** How far below the baseline the box reaches (descenders and the halo). */
const BELOW_BASELINE_PX = 4
/** The least room kept between two labels (CSS px); a label may touch a symbol's edge (a name sits just outside its own). */
const GAP_PX = 2

/** The box a label covers drawn at `spot`. */
export function labelBox(spot: LabelSpot, text: string): Box {
  const width = labelTextPx(text)
  const x = spot.anchor === 'start' ? spot.x : spot.anchor === 'end' ? spot.x - width : spot.x - width / 2
  return { x, y: spot.y + BELOW_BASELINE_PX - LABEL_HEIGHT_PX, width, height: LABEL_HEIGHT_PX }
}

const overlap = (a: Box, b: Box, gap: number) => a.x < b.x + b.width + gap && b.x < a.x + a.width + gap && a.y < b.y + b.height + gap && b.y < a.y + a.height + gap

/**
 * Places the labels in the order given (most important first): each at its first spot that covers no label already placed and no other
 * object's symbol; a label with no such spot is left out (null), unless it is kept (then at its last slot, else its first spot). A label whose slot in the
 * last placement (`previous`, by key) is still offered and free goes back to it first, so labels do not hop as objects move (old minor F1).
 */
export function placeLabels(requests: readonly LabelRequest[], symbols: readonly SymbolBox[], previous?: ReadonlyMap<string, string>): Map<string, LabelSpot | null> {
  const placed: Box[] = []
  const out = new Map<string, LabelSpot | null>()
  for (const r of requests) {
    const last = previous?.get(r.key)
    const before = last === undefined ? undefined : r.spots.find((s) => s.slot === last)
    const tries = before ? [before, ...r.spots.filter((s) => s !== before)] : r.spots
    const free = tries.find((s) => {
      const b = labelBox(s, r.text)
      return !placed.some((p) => overlap(p, b, GAP_PX)) && !symbols.some((o) => o.owner !== r.owner && overlap(o.box, b, 0))
    })
    const at = free ?? (r.keep ? (before ?? r.spots[0] ?? null) : null)
    out.set(r.key, at)
    if (at) placed.push(labelBox(at, r.text))
  }
  return out
}

/** How far from its symbol's centre a name is written: beside it (left or right), or above or below it (CSS px). */
const NAME_BESIDE_PX = 16
const NAME_ABOVE_PX = 20
const NAME_BELOW_PX = 28
/** A spot within this of the symbol's heading (cos 45°) lies on its beam. */
const ON_BEAM_COS = Math.SQRT1_2 - 1e-9

/**
 * Where an object's name may go around its symbol's centre `at`, most preferred first (plan-labels design, rule 2): to the right of it,
 * or to its left when the symbol faces right (`facing`, its unit heading on the screen); then the other side, then above, then below. No
 * spot on the side it faces (within 45° of its heading): a name never covers its own beam or wedge and the angle written there (old minor F1).
 */
export function nameSpots(at: { x: number; y: number }, facing?: { x: number; y: number }): LabelSpot[] {
  const right = { spot: { x: at.x + NAME_BESIDE_PX, y: at.y + 4, anchor: 'start', slot: 'right' }, dir: { x: 1, y: 0 } } as const
  const left = { spot: { x: at.x - NAME_BESIDE_PX, y: at.y + 4, anchor: 'end', slot: 'left' }, dir: { x: -1, y: 0 } } as const
  const above = { spot: { x: at.x, y: at.y - NAME_ABOVE_PX, anchor: 'middle', slot: 'above' }, dir: { x: 0, y: -1 } } as const
  const below = { spot: { x: at.x, y: at.y + NAME_BELOW_PX, anchor: 'middle', slot: 'below' }, dir: { x: 0, y: 1 } } as const
  const sides = facing !== undefined && facing.x > 0.3 ? [left, right] : [right, left]
  return [...sides, above, below].filter((c) => facing === undefined || c.dir.x * facing.x + c.dir.y * facing.y < ON_BEAM_COS).map((c) => ({ ...c.spot }))
}
