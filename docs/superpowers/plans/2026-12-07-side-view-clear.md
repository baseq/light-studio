# Side view keeps the selection clear Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans.

**Goal:** Pan the plan up once on selection so the side view does not cover the selected symbol or its target.

**Spec:** `docs/superpowers/specs/2026-12-07-side-view-clear-design.md`

## Review Focus

- The side view in the left corner (covered points measured against the chosen corner, not the right one).
- A target far above the symbol on screen: only the symbol is cleared (rule 2).
- The symbol off screen: no pan.
- A drag that selects: no pan under the finger.
- Switching to the plan with a light already selected: one pan once the side view can be drawn.

### Task 1: `sideViewClearShift(area, size, symbol, target): number` (CSS px up, ≥ 0) in `src/core/view/sideView.ts`

Tests in `src/core/view/sideView.test.ts`: none covered → 0; symbol under the side view in both corners → shift puts it 22 px above its top;
target also under → the larger; target that would leave the top → symbol only; symbol outside `area` → 0.

### Task 2: trigger in `SideViewOf`

An effect keyed on the selected id and on the side view being drawable: unless `planDragging()`, set `planView.centre.z += shift ×
metresPerPixel`. Unit test in `src/ui/plan/SideView.test.tsx` if the harness allows; e2e in `e2e/plan.spec.ts`: a spot near the bottom of
the plan, selected by a tap, ends above the side view's rectangle.
