# The plan keeps the selection clear of the side view (m3)

Source: `docs/ux-reviews/2026-12-01-ipad-ux-review.md`, finding m3. Owner approved 2026-12-07 ("yes").

Why: with a light low in the plan, the side view covered it in both corners; only its beam showed.

## Rules

1. When a light, camera, board or frame becomes selected (or the side view first appears for it), and the side view, placed as today
   (bottom right, or bottom left when that covers fewer), still covers the selected symbol or its target dot (within 22 px), the plan pans
   straight up by the least amount that puts every covered point at least 22 px above the side view. The zoom is kept.
2. If that would push the symbol or its target out of the top of the visible plan (closer than 22 px to its top), it pans only enough to
   clear the symbol.
3. Nothing when the symbol is not in the visible plan, while a plan drag runs (a press on an unselected light that drags it), or later:
   the user's own pans are never undone. No undo step (a view change).

Narrowed 2026-12-16 (`2026-12-16-hold-and-plan-pan-design.md`): once per selection, not each time the side view appears for it.

## Approaches

- **Pan once on selection.** Chosen: no extra control, the selection is visible without a tap.
- A button collapsing the side view to a strip: one more tap each time. Kept for later if needed.

## Left to the builder

- The pure maths in `src/core/view/sideView.ts` (`sideViewClearShift`), the trigger in `src/ui/plan/SideView.tsx`.
