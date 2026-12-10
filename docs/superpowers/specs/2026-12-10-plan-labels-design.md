# The plan's labels never print over each other (UX review m9)

## Why

In the plan, names print over each other ("Fresnel spot 1" over "Large soft box 1"; Camera 2, 3 and 4 stacked), and the angles ("30°",
"180°") sit on their wedges with no hint of what they are (review m9, screenshots `47-plan-snap-middrag.png`, `90-portrait-plan-led.png`).

## Approaches

- **Keep every angle, worded, and place all labels so none overlaps (chosen by the owner, option A).** The owner's 2026-11-28 decision
  that the plan writes each light's spread stands; crowding thins the unselected angles first.
- Show the angle only for the selection (the review's suggestion, option B). Calmer, but a light's spread shows only once it is tapped.

## Rules

1. Each angle says what it is: "30° beam" for a light's spread (a spot's cone, a soft box's 180°), "40° view" for a camera's horizontal field
   of view. A bulb has none, as before.
2. A name's places, in order: its usual side (right of its symbol, or left when the symbol faces right), the other side, above, below. An
   angle's places: where it is written today, else one line below or above. A place whose label would not lie wholly inside the plan in view (under the top bar or an open drawer, off an edge) is not used, unless
   no place would (an object under the drawer). The camera inset's hole counts as taken.
3. Labels are placed in this order: the selection's name and angle (and a dragged object's, or one whose target is dragged), then the other
   names, then the other angles, each in drawing order. Each takes its first place that covers no label already placed (2 px apart) and no
   other object's symbol (a light's or camera's within 15 px of its centre, a board's or frame's within 6 px); with none free it is left out.
4. The selection's labels are never left out: with no free place they take their first.
5. Labels are drawn over all symbols. A turned-off light's labels stay dimmed.

## Left to the builder

- Label widths are estimated (7.2 px a character at 12 px); the e2e test checks the drawn boxes in the browser.

## Tests

- Unit: `src/core/view/planLabels.test.ts` (placement), `src/ui/plan/PlanOverlay.test.tsx` (four stacked cameras, two lights on one spot,
  worded angles, a crowded angle left out but the selection's kept).
- E2E: `e2e/planLabels.spec.ts` (three lights close together on the iPad: no two drawn labels overlap; the selection's name and beam shown).
