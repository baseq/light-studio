# Camera outlines only where they help (UX review p2)

Date: 2026-12-14. Status: approved by the owner ("yes, build it").

## Why

The review (p2): every camera's field-of-view outline (the frustum out to the focus distance) is drawn in blue in the 3D view in every
stage, cluttering the set while one is building it or lighting it.

## What changes

1. In the Set stage a camera's field-of-view outline (its frustum and focus plane) is drawn only while that camera is selected. In the
   Light stage also the active camera's, always: lighting is done to the shot, and a light's stand is kept out of it (the owner's choice
   after review). Every camera keeps its body and lens, in its colour (orange for the active one), so it can be seen and tapped.
2. In the Camera stage every camera's outline is drawn, as before: framing shots is that stage's work.
3. The plan is unchanged (its camera symbols and wedges are how cameras are placed there).

## Approaches considered

- Hide the outlines of unselected cameras in Set and Light (chosen).
- Fade them instead: faded lines still cross the set; the clutter was the finding.

## Tests

Unit: `cameraOutlineShown(stage, selected, active)`. E2E: with two cameras, both outlines drawn in the Camera stage with neither selected;
in Set neither while a box is selected, the selected camera's once selected; in Light the active camera's and not the other's.
