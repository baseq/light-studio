# Camera placement (M6), and the small plan's framing

Source: `docs/ux-reviews/2026-12-01-ipad-ux-review.md`, finding M6; and the M5 review's follow-up on the small plan. Owner approved
2026-12-01 ("yes" to both, my picks).

## Why

A new camera landed about 1.3 m from the subject (a hard-to-read close-up), and Cameras 2 to 4 stacked almost on top of each other, so the
camera grid showed four near-identical shots. Separately, the plan framed on the whole set (M5) is very coarse in the camera stage's small
inset plan (a 20 m set in about 250 px).

## Camera rules

1. **Subject**: as for new lights (`defaultTarget`): the selected object, else the one nearest the floor point in view; the aim point is
   its top, no higher than 1.6 m (aim-lock design rule 1). No objects: 3 m ahead of the view at 1.6 m, as for lights.
2. **First direction and distance**: from the subject toward the editor (3D) camera, horizontally; distance = 60% of the editor camera's
   horizontal distance to the subject, held to 2.5–6 m, so the new camera stands in front of the eye and is seen (builder's call, found
   when a camera at the eye's own distance landed out of view). Height 1.6 m.
3. **Further cameras**: the same distance and height, the direction turned round the subject by 30° to the view's left, then right, then 60° left, ... (left first:
   a new camera is selected and its drawer opens on the right in landscape; builder's call after the final review), the first spot that is at least 0.5 m from every camera, clear of props and models (0.3 m), and inside the set's
   bounds (0.3 m in). Since the first spot is taken by Camera 1 while the view stays put, Camera 2 lands 30° round.
4. Every camera looks at the subject's aim point (pitch, no roll). Added from a ring (aimed), it is aimed at that point.
5. **A floor point from a hold** puts the camera there, as today (1.6 m, stepped clear of other cameras), looking at the subject.
6. No spot found round the circle: today's placement. No canvas: today's placement.

## Small plan rules

7. When the plan is the small inset (the camera stage's editor inset), its fit frames the shown objects (their floor boxes) with the fit
   margin and at least 4 m across; an empty scene frames the set's bounds. The full-size plan keeps framing the set's bounds.
8. The plan fits again when it changes between full size and the small inset (as well as on a new scene and on Fit).

## Approaches

- **Chosen: a circle round the subject**, starting from the view direction: a second camera is a second angle.
- Copy "Set from view" (camera at the eye): exact, but the eye is often far or overhead in 3D; cameras would still stack. Dropped.
