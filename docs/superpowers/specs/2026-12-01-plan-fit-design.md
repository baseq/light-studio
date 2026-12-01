# Plan fit (M5)

Source: `docs/ux-reviews/2026-12-01-ipad-ux-review.md`, finding M5. Owner approved 2026-12-01 ("your pick": the set's boundary).

## Why

The plan first opened fitted to the objects (one table filled the screen) and had no way back to "show everything" except pinching.

## Rules

1. **Framed means the set's boundary** (the scene's bounds, chosen at scene creation), with the existing fit margin, in the part of the
   editor view the top bar and drawer leave visible (`planFitInsets`), as the first fit already does. Objects never lie outside the bounds
   (moves are held inside; the sun is in the sky and was never fitted).
2. **The first plan frame for a scene** (per load, as today) frames the boundary instead of the objects.
3. **A Fit button** beside the plan's scale bar (named "Fit", at least 44 px) frames the boundary again on the next frame. It changes only
   the plan's view: no document change, no undo step. It shows wherever the scale bar shows (the plan, including the small inset plan).

## Approaches

- **Chosen: the boundary.** Predictable, the same every time; walls along the edges and empty space for lights are in view.
- Objects plus a margin with a minimum span: bigger, but jumps as things are added and hides the empty room. Dropped (owner: my pick).
- A double-tap on empty plan to fit: a tap there already deselects; left out.

## Left to the builder

- How the button asks the plan camera to refit (a request flag read by the plan camera's frame, plus a frame request).
