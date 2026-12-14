# Old minors, round D

Source: the old minor findings recovered from the M1-m10 and pre-review reviews (scratch list, not tracked), round D as approved by the
owner on 2026-12-14 ("yes, start round D"). Each was reproduced with a failing test first.

## Fixes

- **D1, Set from view looking straight down.** An aimed camera set from a view looking straight down (or up) took the camera's old
  heading, so the picture turned. The aim now keeps the view's own heading (`yawOfRotation` of the view) as its fallback yaw.
- **D2, a shot switch.** The gizmo, the Transform bar, the target marker, the "Aimed at" line and the position fields' range read the
  active shot inside a store selector, which does not run again when the shot changes. They now take it from `useActiveShot()`, a hook
  that renders again on a switch.
- **D3, brightness stops.** A step is rounded to 3 significant figures (at most 0.007 of a stop), so no long tails are stored (no
  999.9999999 lm); a third up and down comes back to round values such as 1000, and otherwise to within one unit of the third figure
  (795 up and down is 794), which never grows. A step down never brightens: a light at 0 lm (an older or imported scene; the slider starts at
  1) stays at 0, with no undo step.
- **D4, Scale near the ceiling.** A Scale-handle drag is previewed as its release stores it: the lowest point kept, then the origin held
  inside the bounds (`holdScaled`), so it no longer jumps on release.
- **D5, read-only Camera stage.** Its Add button says "This scene is read-only" instead of doing nothing.
- **D6, 1, 2 and 3 with a menu open.** The stage keys do nothing while a menu (Options, a ring) is open: its items belong to the stage it
  opened on.
- **D7, the Camera stage's small plan.** A camera added outside the small plan fits it again (`showInSmallPlan`: 16 px in from its edge
  counts as shown); one added inside leaves the view and the user's pinch alone. Walls are left out of the small plan's framing.
- **D8, portrait notices.** The notice and the import message stand above the open bottom sheet instead of over its fields.

## Calls made (builder's)

- D3: 3 significant figures, not 4: 4 still left 999.5 after a third up and down.
- D7: lights and cameras stay in the small plan's framing (they are what the Camera stage works with); only walls are left out (they run
  along the set, and framing them is framing the set, which the small plan is there to avoid). Only an added camera refits the plan, and
  only when it is outside it.
- D7: a scene with only walls now frames the set's bounds in the small plan (no objects: rule 7's empty case).
