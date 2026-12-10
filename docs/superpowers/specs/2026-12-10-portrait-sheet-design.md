# Portrait drawer: a bottom sheet on the iPad too (UX review m8)

Date: 2026-12-10. Status: approved by the owner ("yes").

## Why

The review (m8): in iPad portrait (834 pt wide) the settings drawer is a side column taking about 40% of the width at full height, its
lower half empty, and the selected box's X arrow goes under it. The stage screen already has a bottom sheet, but only for portrait windows
narrower than 700 px: no iPad is.

## What changes

1. **Every portrait window (height > width) gets the bottom sheet**, whatever its width. Landscape and square windows keep the side drawer.
   `SHEET_BELOW_PX` goes.
2. **The sheet takes the lower half** of the window: its top is at `max(bar + 320, round(height × 0.5))` (was × 0.45), so at least 320 px of
   scene stay under the top bar (a ring fits). On an 834 × 1194 iPad: the scene is the top 597 px over the full width.
3. Unchanged: the sheet tucks away with its handle or a swipe down on its head; its body scrolls; the Add button, the Transform bar, the
   gizmo (gizmo-fit design), the plan fit and the camera grid already keep clear of an open sheet.

4. **The 3D view pans once to keep the selection in view** (owner's choice, "pan once on select", after the first build showed it). The editor
   view is centred on the window's middle, which is now the sheet's top edge: a new box sat half under the sheet and the Transform bar,
   its gizmo at its smallest. With a bottom sheet open, when the selected object's centre lies outside the free area (the editor view less
   the top bar, the sheet and the bottom controls' row: the gizmo's free area) shrunk by 48 px (`CLEAR_MARGIN_PX`, the smallest gizmo's
   reach), the 3D view pans (camera and orbit target moved together, in the camera's plane: no turn, no zoom) so the centre lands in the
   middle of the free area. At most once per selection: on the first frame the sheet is open while it is selected; a new selection, or
   none, starts again. Not in the plan (it has its own pan) or with the editor view hidden; not for the side drawer (landscape is
   unchanged).

5. **Views the sheet would hide lie above it** (review fix). With a bottom sheet open (the grid insets' bottom), `layoutRects` lays out in
   the area above it: both split views (stacked, or side by side on a 12.9" iPad), the camera view alone or large, and the inset (just
   above the sheet). The editor view alone or large keeps the whole canvas: rule 4 pans its selection clear. The pan does nothing when the
   free area is smaller than twice the margin.
6. Known moments a selection gets its pan later, by rule 4's wording: switching from the plan to 3D, turning the iPad to portrait, undo or
   redo changing the selection, opening a tucked sheet. Each is the first frame the sheet is open while that object is selected.

## Approaches considered

- A sheet dragged between half and nearly full height (detents, as Apple Maps): every part that keeps clear of the sheet would follow its
  height live. Left for later, if half height proves small on the iPad.
- A wider breakpoint (sheet below 1100 px in portrait) instead of all portrait: no portrait window is better served by a full-height side
  column, so the width test goes.

## Tests

- Unit: the geometry for iPad portrait (sheet, top at half height), narrow portrait (sheet), a large portrait window (sheet), landscape and
  square (side); the shell shows `data-mode="sheet"` at 834 × 1194.
- E2E (drawers.spec, 834 × 1194): the drawer opened on a selection is a full-width sheet from half height to the bottom.
- Unit: the pan's pixel shift (none inside the shrunk free area; to its middle otherwise); the camera move puts the object's page point
  there (perspective); the once-per-selection rule.
- E2E: a box added in iPad portrait ends in the middle of the free area above the Transform bar, with its gizmo at more than the smallest
  size; selecting it again does not pan.
