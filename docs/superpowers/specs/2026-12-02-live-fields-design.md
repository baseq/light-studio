# Live drawer fields, rounding, and real ISO values (m1)

Source: `docs/ux-reviews/2026-12-01-ipad-ux-review.md`, finding m1. Owner approved 2026-12-02 (Auto ISO: "snap to real iso values").

## Rules

1. **Live during a drag.** While a drag of the selected object runs (gizmo, plan move or turn, side-view height: any drag that shows the
   drag readout), its drawer's Position, Rotation and Size fields show the object as it is being dragged; on release they show the saved
   value. The document still changes only on release (one undo step).
2. **Rounding shown.** Position and Size in metres show 2 decimals; Rotation in degrees shows 1 decimal. Full precision is kept; a field
   left unchanged commits nothing (as today).
3. **Auto ISO picks a real ISO**: the nearest third-stop value (50, 64, 80, 100, 125, 160, 200, 250, 320, 400, 500, 640, 800, 1000, 1250,
   1600, 2000, 2500, 3200, 4000, 5000, 6400, 8000, 10000, 12800, 16000, 20000, 25600), nearest in stops. The exposure then lands within
   1/6 stop of 18% grey, and the reading shows the difference ("+0.1 stops").

## Approaches

- **Live: the drawer reads the dragged object while a drag readout shows.** Every drag path already sets the readout on each move, so one
  hook covers them all; no new state per drag path. Chosen.
- A live-transform store written by each drag path: more code in five places. Dropped.
- ISO kept exact and only displayed rounded: the number shown would not be the one used. Dropped (owner).
