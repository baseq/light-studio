# Gizmo: thick handles that keep in the free view (UX review m5)

Date: 2026-12-10. Status: approved by the owner ("yes").

## Why

The review (m5): the rotate rings are 1 pt lines that read as fragile, and for a high light the gizmo is larger than the free view: its
rings run under the top bar and off the screen edge.

Cause: three-stdlib draws the rings and arrow shafts as `THREE.Line`, which WebGL draws 1 px wide whatever `linewidth` says. Its size on
screen is fixed: the unit radius is `size × 1.9 / 7` of the view's half height (zoom 1), so with `size` 1.6 on touch the outer rotate ring
(radius 1.25) spans about 54% of the view's height, wherever the object is.

## What changes

1. **Thick handles.** Every `Line` of the visible gizmo (rotate rings, arrow shafts, the plane handles' edges) is drawn as a solid band
   4 px wide (`HANDLE_WIDTH_PX`) over a dark outline 1.5 px wider on each side (`OUTLINE_PX`, colour #000 at 0.6 opacity). The band keeps
   the line's name, colour and opacity, so three-stdlib's own update (turning the half rings to the eye, flipping, highlighting the grabbed
   axis, hiding with showY) works on it unchanged. The width stays the same on screen: the bands are rebuilt when the gizmo's pixel scale
   changes by more than 15%. The invisible grab areas (gizmoPickers.ts) are not changed.
2. **The gizmo keeps inside the free view.** The free area is the editor view less what the screen covers: the top bar, an open drawer
   (side or bottom sheet) and the bottom controls' row (the camera grid's insets, `cameraGridInsets()`, with `controls` added to the
   bottom). The gizmo's outer reach (1.25 × unit radius in Rotate, 1.15 in Move and Size) is held within the distance from its centre to
   the nearest edge of the free area, less 4 px:
   - fits at the normal size (1.6 touch, 1 mouse): normal size;
   - otherwise shrunk to fit, but the unit radius (the X, Y, Z rings) is never below 28 px (rings 56 px across: a fingertip);
   - a centre outside the free area (under the top bar, behind the drawer) gets the smallest size;
   - the size is held while a handle is dragged, so the handle does not change size under the finger.
   - the reach counts the band's half width and outline, and perspective: off the view's centre the gizmo is drawn larger than at it
     (nearer in depth than in distance, and stretched across the view). The stretch is measured: the outer ring is projected at 128
     points (`perspectiveStretch`). An object at the eye (a camera set from the view) or behind it counts as no stretch, and with no
     size on screen to go by the gizmo keeps its normal size, so nothing turns NaN.
3. The gizmo stays centred on its object; nothing else about picking or dragging changes.

## Not changed / left

- An object at the very edge or under the top bar still has part of its smallest gizmo covered: panning brings it into view.
- The camera inset (small camera view over the editor) is not avoided.

## Approaches considered

- Cap only to the free area's half size (centre ignored): simple, but a high light's rings still run under the top bar, which is the
  finding. Rejected.
- Move the gizmo away from its object to keep it whole: confusing. Rejected.
- Fat lines (three's `Line2`/LineMaterial): a second material system and resolution plumbing for each view; tube meshes reuse the
  gizmo's own material handling. Tubes chosen.

## Tests

- Unit: the size rule (fits, shrinks, minimum, centre outside, drawer and bottom row counted); the thick bands replace every line, keep
  name/colour, and have the outline behind; a rebuild only on a >15% change.
- E2E: a box high in the view, Rotate: the gizmo's drawn extent stays below the top bar and inside the window (all four projects).
- The e2e helper `dragGizmoHandle` finds the handle again after tucking the drawer away: the gizmo may then be larger.
