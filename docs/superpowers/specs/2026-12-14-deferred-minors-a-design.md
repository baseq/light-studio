# Deferred minors, group A: what a user would see

Date: 2026-12-14. Status: approved by the owner ("yes" to group A as proposed).

## A1. "Add here" adds near what was held (p1 review M1)

Before: "Add here" used the floor point the hold's ray met beyond the object, with no limit: holding a light high up could put the new
object metres behind it, out of sight; when the ray met no floor the item was disabled with no reason.

Now, in 3D: the add goes to the floor point held when it is within **2 m** (`ADD_HERE_REACH_M`, measured on the floor) of the held object's
nearest point on the floor (a wall's run from end to end, else the point under the object); farther, to the point 2 m from it towards the
point held; with no floor point, to the floor under the held object. In the plan the floor point is under the finger and is kept as it is
(review I1: measuring from a long wall's middle pulled the add metres along it). "Add here" is disabled only in a read-only scene, and does
nothing when the held object is gone.

## A2. The dark plan reads clearly (p5 review minors 1, 2, 9)

- A diffusion frame keeps its dashed outline visible on dark paper: its dash is drawn in the paper colour over the white cloth line (on light
  paper as before: dark dashes), so a frame never looks like a white board.
- A beam's (and a frame's fan's) fill is stronger on dark paper (beams 0.22 light as before, 0.4 dark; fans 0.1 and 0.2) so deep gels show.
- The dark pills over the views (notices, drag readout, hold hint) get a faint light edge in dark mode.

## A3. A lost release does not swallow the next tap (M3 Task 1 minor)

Checked first; if a hold whose release never came (pointercancel, a system gesture) can make the next tap do nothing, the hold's pending
timer and click swallow are cleared when a new press starts.

## Tests

Unit: the reach rule (near kept, far clamped to 2 m along the line, none: under the object; the ring item enabled without a floor point);
frame dash and beam opacity inks; the hold reset. E2E: the appearance spec extended where a browser is needed.
