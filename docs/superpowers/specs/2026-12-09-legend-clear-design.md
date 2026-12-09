# The false-colour legend clear of the screen's controls (m6)

Source: `docs/ux-reviews/2026-12-01-ipad-ux-review.md`, finding m6. Owner approved 2026-12-09 ("yes").

Why: with one camera large, its picture and the legend strip filled the camera rectangle to the screen's bottom: the legend's last lines ran
under the Fine/Snap bar and the Add button, and its start under the small plan. The camera grid already fitted the visible area.

## Rules

1. While false colour is shown on the stage screen, one camera's picture and its legend fit the visible area as the grid does: below the
   top bar, clear of an open drawer (side or sheet), above or right of the small plan (whichever shows more picture), and above the bottom
   controls' row (16 + 56 + 8 = 80 px: the Add button and the Fine/Snap bar beside it).
2. The legend stays a strip under the picture, or a column beside it when that side has room; the choice between them is unchanged.
3. The grid's legend strip keeps above the bottom controls' row too.
4. With false colour off nothing changes: the picture keeps the whole camera rectangle.
5. Only when needed: a legend that is already clear where it is placed today (a column beside the picture in a wide view, clear of the
   drawer and the small plan) leaves the picture where it is. (Ruling, made while building: an existing test requires metering to be
   identical with false colour on and off where the legend fits beside the gate.)
6. Turning false colour on still draws exactly one frame: the strip width the legend would have is worked out while it is off
   (`ViewRects.stripWidth`), so the legend is measured at it beforehand.

## Approaches

- **Fit picture and legend into the visible area while false colour is on.** Chosen: the legend stays readable beside the picture.
- The legend in the drawer: not visible while looking at the picture. Dropped.
- The legend only while a "?" is held: hidden by default, awkward on a tablet. Dropped.

## Implementation (small change; no separate plan)

- `GridInsets.controls` (the bottom row's height), set by `StageShell`; `viewRects` adds it to the bottom while the legend is shown and
  fits one camera's gate and legend with `gridArea` + `fitGateAndLegend`. `ViewLayout` reads the insets while the legend is shown.
- The legend measures its strip at the strip's own width once placed.
- Tests: `src/core/view/viewRects.test.ts` (iPad landscape and portrait, drawer and sheet, camera and inset layouts); `e2e/legendClear.spec.ts`.
