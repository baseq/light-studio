# An open ring hides the Transform bar (UX review m7)

## Why

The Transform bar (Move, Rotate, Scale, Fine, Snap) floats left of the Add button. The Add button's ring opens up and to the left of the
button, and a hold near the bottom opens its ring there too: either lands on the bar, which shows faintly through the translucent ring
(review m7, screenshots `82-camera-limit.png`, `86-portrait-add-ring.png`).

## Approaches

- **Hide the bar while a ring is open (chosen).** A ring is modal: a tap outside it lands on its backdrop and closes it, so the bar cannot be
  used while a ring is open anyway, and the ring offers Move, Rotate and Scale itself. One condition in the bar; covers every ring.
- Lay the ring out clear of the bar. Rejected: a hold's ring near the bottom would open further from the finger (a longer slide to pick),
  and the ring layout would have to know the bar's size and both of its placements.

## Rules

1. While a ring is open (`editorStore.ring !== null`), of any kind (the Add button's, a hold's on the floor or on an object), in any stage,
   in the plan or in 3D, the Transform bar is not shown, nor its "Aimed: move only" note.
2. When the ring closes (a pick, a tap outside, Escape), the bar is shown again as before; Fine, Snap and the gizmo mode are unchanged.

## Tests

- Unit (`src/ui/TransformBar.test.tsx`): with an object selected, opening a ring hides the bar; closing it shows it again with Fine still on.
- E2E (`e2e/ringHidesTransformBar.spec.ts`, iPad): select an object, open the Add ring, the Transform group is gone; Escape, it is back.
