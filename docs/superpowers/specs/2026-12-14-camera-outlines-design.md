# Camera outlines only where they help (UX review p2)

Date: 2026-12-14. Status: approved by the owner ("yes, build it").

## Why

The review (p2): every camera's field-of-view outline (the frustum out to the focus distance) is drawn in blue in the 3D view in every
stage, cluttering the set while one is building it or lighting it.

## What changes

1. In the Set and Light stages a camera's field-of-view outline (its frustum and focus plane) is drawn only while that camera is selected.
   Every camera keeps its body and lens, in its colour (orange for the active one), so it can be seen and tapped.
2. In the Camera stage every camera's outline is drawn, as before: framing shots is that stage's work.
3. The plan is unchanged (its camera symbols and wedges are how cameras are placed there).

## Approaches considered

- Hide the outlines of unselected cameras in Set and Light (chosen).
- Fade them instead: faded lines still cross the set; the clutter was the finding.

## Tests

Unit: `cameraOutlineShown(stage, selected)`. E2E: with a camera, the outline is drawn in the Camera stage, not in the Set stage while
another object is selected, and drawn in the Set stage once the camera is selected.
