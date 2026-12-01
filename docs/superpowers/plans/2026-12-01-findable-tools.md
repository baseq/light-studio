# Findable Object Tools Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Move/Rotate/Scale on the Transform bar, and a one-time empty-scene hint that teaches the hold.

**Architecture:** `TransformBar` derives its mode buttons from `objectRingItems` (one source of truth for what an object offers and why not). A new `HoldHint` reads a device flag kept in `localStorage`; `editorStore.openRing` sets it when a ring opens by a hold.

**Tech Stack:** React 19, zustand, vitest + Testing Library, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-01-findable-tools-design.md`

## Global Constraints

- Hint text exactly "Tap + to add a set piece · Hold on the floor or an object for more"; close button named "Close hint".
- Storage key exactly `lightStudio.holdHintDone`; every storage access in try/catch.
- Buttons ≥ 44 px tall; files LF (see memory: Python writes with `newline=''`).
- e2e: one Playwright process at a time, low priority, ≤ 6 workers; never touch port 5173.

## Review Focus

1. An aimed light selected: Rotate disabled with the reason as its description; tapping does nothing. → Task 1 test.
2. Selection changes to a light while in Scale mode: the bar shows no Scale button (the gizmo already shows move handles). → Task 1 test.
3. Portrait iPad (834 px) with the inset: the wider bar must not overlap the inset; it goes to a column. → Task 1 placement test with the new width.
4. Storage unavailable (throws): the hint still shows and can be closed for the session. → Task 2 test.
5. A read-only tab: no hint, no mode buttons. → Task 1 and Task 2 tests.

---

### Task 1: Mode buttons on the Transform bar

**Files:** Modify `src/ui/TransformBar.tsx`; Test `src/ui/TransformBar.test.tsx`; e2e `e2e/findableTools.spec.ts` (new, first test).

**Interfaces:** Consumes `objectRingItems(node, isActiveCamera)` from `src/ui/stage/stageRings.ts`. Produces: exported `transformBarWidthPx(buttons: number): number` and `transformBarColumnHeightPx` unchanged semantics; `TRANSFORM_BAR_WIDTH_PX` stays exported as the two-button width for callers that only show Fine/Snap.

- [ ] Step 1: failing tests in `TransformBar.test.tsx`:
  - "a selected box shows Move, Rotate and Scale before Fine and Snap; Move is pressed by default; tapping Rotate sets rotate mode".
  - "an aimed light shows Move and Rotate (disabled, its reason as description) and no Scale".
  - "in the plan, and while drawing walls, only Fine and Snap".
  - "beside the Add button the bar is as wide as its five buttons; where that would reach the inset it is a column above the button".
- [ ] Step 2: `npx vitest run src/ui/TransformBar.test.tsx` → FAIL.
- [ ] Step 3: implement (resolved node in the active shot; `isActiveCamera` from `doc.activeCameraId`).
- [ ] Step 4: same command → PASS; e2e "on a tablet a selected box’s bar turns it: Rotate then a gizmo ring drag" in `e2e/findableTools.spec.ts`.
- [ ] Step 5: commit `feat(tools): Move, Rotate and Scale on the Transform bar`.

### Task 2: Empty-scene hint

**Files:** Create `src/ui/HoldHint.tsx`, `src/ui/holdHint.ts` (the flag: `holdHintDone(): boolean`, `markHoldHintDone(): void`, `subscribeHoldHint`); modify `src/store/editorStore.ts` (`openRing` marks it when `!ring.fromButton`), `src/ui/stage/StageShell.tsx` (mounts it); Tests `src/ui/HoldHint.test.tsx`, e2e second and third tests; docs: `docs/manual-checks/m3-tablet.md` K11, review M4 status line.

- [ ] Step 1: failing tests: "shows on an empty editable scene"; "not with a node, nor read-only"; "closing it hides it and remembers"; "a hold-opened ring ends it, the Add button's does not"; "with storage throwing it still closes for the session".
- [ ] Step 2: run → FAIL. Step 3: implement. Step 4: run → PASS; e2e "the hint shows on a new scene, closes, and stays closed after a reload" and "a hold on the floor ends the hint".
- [ ] Step 5: `npm test`, lint, typecheck, `npm run e2e:quick` → 0 failed. Commit `feat(tools): a one-time hint that teaches the hold`.
