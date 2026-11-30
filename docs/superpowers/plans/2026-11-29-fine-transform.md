# Fine Moves and Turns Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Moves and turns can be made small and precise by hand, in 3D and in the plan. The gizmo's handles are easy to hit with a finger, and snapping happens only when asked for, in steps from where the drag started.

**Architecture:**
- A pure module, `src/core/math/fineDrag.ts`, holds the drag maths: Fine scaling with re-basing, snapping counted from the start, the swept screen angle, and the readout text.
- The gizmo keeps three-stdlib's TransformControls but always passes it null snaps. It post-processes each change in `onObjectChange`: Fine and snap for moves; for turns, our own swept-angle rotation about the control's axis.
- Its picker meshes are widened, and a press that misses every handle is moved onto the nearest one within a radius.
- The plan's drag and rotate handle use the same module.
- A floating Transform bar (Fine and Snap toggles) and a drag readout are shared UI.

**Tech Stack:** React 19, React Three Fiber, drei `TransformControls` (three-stdlib), zustand, vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-11-29-fine-transform-design.md` (approved 2026-11-29). It extends `docs/superpowers/specs/2026-11-26-m3-tablet-first-layout-design.md`. It runs on branch `m3-tablet-first-layout`, after M3 Task 7 and its final review.

## Global Constraints

- Fine factor: **0.1** (`FINE_FACTOR`). A turn follows the swept screen angle **1:1** (`TURN_GAIN = 1`): half a finger circle around the object is half a turn; with Fine, a twentieth of a turn (spec §3).
- **Snap is off by default.** Steps are counted from the drag's start, both for moves and for turns. Rotate steps are **1, 5, 15, 45, 90** degrees; move steps are unchanged. Walls keep their own corner snapping (onto ends; 15° while drawing).
- **Keyboard modifiers during a drag:**
  - **Shift** turns Fine on.
  - **Ctrl** (or Cmd on macOS) turns Snap on.
  - Each works alongside its toggle (logical OR).
- **Grab areas:** arrow and ring pickers are **2.5×** wider on touch (`pointer: coarse`) and **1.5×** with a mouse. The near-miss radius is **24 px** on touch and **10 px** with a mouse.
- Fine and Snap are editor settings: not saved and not undoable. Each drag is still **one undo step**.
- **Readout text:**
  - a single-axis move reads `+12 cm along X`;
  - a multi-axis move lists its non-zero axes: `X +12 cm · Z −4 cm`;
  - a turn reads `+3.5°`;
  - ` · Fine` and/or ` · Snap` is appended when on.
  - **Units:** below 10 cm, one decimal of cm (`+1.2 cm`); from 10 cm to under 1 m, whole cm; from 1 m, metres with 2 decimals (`+1.23 m`). Degrees always have one decimal. The minus sign is U+2212.
- **Process:** e2e never weakens an assertion. A spec that relied on snapping being on by default turns Snap on explicitly. Commits use the baseq identity with the trailer `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Playwright runs one process at a time at BelowNormal priority with ≤6 workers. Never touch port 5173.

## Review Focus

1. **Fine toggled mid-drag.** The object must not jump; it continues from where it is (re-base). Owned by Task 1 (unit) and Task 2 (e2e).
2. **A turn whose finger crosses ±180° around the centre,** or passes over the centre. The angle must unwrap continuously, with no 360° flip, and must ignore moves within 8 px of the projected centre. Owned by Task 1 (unit) and Task 2.
3. **A near-miss press beside the object while a different object lies behind it.** It must grab the handle and keep the selection; a tap beyond the radius selects as today. Owned by Task 3.
4. **Snap on with a start off the grid** (a light at 1.23 m). Steps go 1.23 → 1.33, never to 1.30. Owned by Task 1 (unit), and by Task 2 and Task 4 (e2e).
5. **An aimed light or camera moved with Fine.** It still turns live to face its target, and stays in bounds (`aimLive`, `holdInBounds` run after our post-processing). Owned by Task 2.

---

### Task 1: The drag maths, the settings, the Transform bar and the readout

**Files:**
- Create: `src/core/math/fineDrag.ts`, `src/core/math/fineDrag.test.ts`
- Create: `src/ui/TransformBar.tsx`, `src/ui/TransformBar.test.tsx`, `src/ui/DragReadout.tsx`
- Modify: `src/core/math/snap.ts` (ROTATE_STEPS_DEG), `src/store/editorStore.ts` (snap default, `fineEnabled`, `dragReadout`), `src/ui/stage/StageShell.tsx` (mount both), and the e2e specs and helpers that need Snap on

**Interfaces (produced):**
```ts
// src/core/math/fineDrag.ts
export const FINE_FACTOR = 0.1
export const TURN_GAIN = 1
export const CENTRE_DEAD_ZONE_PX = 8
/** Running scale of a drag's raw change: effective = base + (raw − rawAtLastToggle) × (fine ? FINE_FACTOR : 1). Re-bases on each fine change. */
export interface DragScaler { apply(raw: number, fine: boolean): number; reset(): void }
export function dragScaler(): DragScaler
/** start + round(delta / step) × step (no float noise, via snapScalar), or start + delta when step is null. */
export function snapRelative(start: number, delta: number, step: number | null): number
/** Signed angle (radians, counter-clockwise on screen positive, screen y down) from `from` to `to` around `centre`, in (−π, π]. */
export function sweptAngle(centre: { x: number; y: number }, from: { x: number; y: number }, to: { x: number; y: number }): number
/** Accumulates per-move swept angles so a full circle reads 2π (no wrap). Moves within CENTRE_DEAD_ZONE_PX of the centre add nothing. */
export interface AngleTracker { move(p: { x: number; y: number }): number /* total */; }
export function angleTracker(centre: { x: number; y: number }, start: { x: number; y: number }): AngleTracker
export type DragChange = { kind: 'move'; delta: { x: number; y: number; z: number } } | { kind: 'turn'; radians: number }
export function formatDragReadout(change: DragChange, fine: boolean, snap: boolean): string
```
```ts
// editorStore additions
fineEnabled: boolean            // default false
setFineEnabled(on: boolean): void
snapEnabled: boolean            // default now false
dragReadout: string | null      // set during a drag, null otherwise
setDragReadout(text: string | null): void
```

- [ ] **Step 1: Write the failing unit tests** in `fineDrag.test.ts`:
  - `dragScaler`: in sequence: apply(10,false) → 10, apply(12,true) → 10.2, apply(22,true) → 11.2, apply(23,false) → 12.2. The toggle points re-base, so no jump.
  - `snapRelative(1.23, 0.07, 0.1)` → 1.23; `snapRelative(1.23, 0.06, 0.1)` → 1.33; `snapRelative(1.23, -0.16, 0.1)` → 1.03; `snapRelative(1.23, 0.06, null)` → 1.29.
  - `sweptAngle({0,0},{1,0},{0,-1})` ≈ +π/2 (screen y down, so up is counter-clockwise).
  - `angleTracker`: moving the point around a full circle in 16 steps totals ≈ 2π, with no jump at ±π. A move to within 8 px of the centre adds 0.
  - `formatDragReadout`:
    - `{move, {x:0.12,y:0,z:0}}` → `+12 cm along X`;
    - `{x:0.012,…}` → `+1.2 cm along X`;
    - `{x:1.234,…}` → `+1.23 m along X`;
    - `{x:0.12,y:0,z:-0.04}` → `X +12 cm · Z −4 cm`;
    - `{turn, 3.5°}` → `+3.5°`;
    - fine and snap on → suffix ` · Fine · Snap`.
- [ ] **Step 2: Run** `npx vitest run src/core/math/fineDrag.test.ts`. Expected: FAIL (module missing).
- [ ] **Step 3: Implement `fineDrag.ts`.** `snapRelative` uses `snapScalar(delta, step)` plus start, rounded to 1e-6.
- [ ] **Step 4: Run it.** Expected: PASS.
- [ ] **Step 5: Store and steps.**
  - `ROTATE_STEPS_DEG = [1, 5, 15, 45, 90]`.
  - `snapEnabled` defaults to false; add `fineEnabled`, `dragReadout` and their setters.
  - Update `editorStore.test.ts`: the defaults, and that neither is saved nor undoable.
- [ ] **Step 6: `TransformBar` test, then implementation.**
  - Two toggle buttons, `aria-pressed`, named "Fine" and "Snap", at least 44 px.
  - Shown only while an object is selected and the scene is not read-only, in every stage and in both Plan and 3D.
  - It sits beside the Add button (to its left), clear of the drawer and the inset at each layout.
  - The Snap button and the ring's Snap settings act on the same `snapEnabled`.
- [ ] **Step 7: `DragReadout`.**
  - Renders `dragReadout` in a small pill, `role="status"`, 64 px above the last pointer position (clamped on screen), when it is not null.
  - The last pointer position comes from a field the drag code sets along with the text: `setDragReadout(text, at?: {x,y})`.
- [ ] **Step 8: Mount both in `StageShell.tsx`.**
  - Add `setSnap(page, on)` and `setFine(page, on)` helpers in `e2e/helpers.ts` (they press the bar's buttons, selecting nothing extra).
  - Run gizmo, plan, aim, walls, ring, stages, views, m3-acceptance and editing on desktop. Every test that fails only because snapping is now off gets an explicit `setSnap(page, true)` before its drag, and no assertion changes. List them in the report.
- [ ] **Step 9: Run unit, typecheck, lint, and those specs on the three device projects.** Expected: PASS.
- [ ] **Step 10: Commit.** `feat: Fine and Snap toggles; snapping off by default and counted from the drag's start`

### Task 2: The gizmo, with Fine, relative snap, a swept-angle turn and the readout

**Files:**
- Modify: `src/engine/Gizmo.tsx`
- Create: `src/engine/fineGizmo.ts`, `src/engine/fineGizmo.test.ts`
- Modify: `e2e/gizmo.spec.ts`

**Interfaces:**
- Consumes: Task 1's `dragScaler`, `snapRelative`, `angleTracker`, `formatDragReadout`, `TURN_GAIN`, the store fields `fineEnabled`, `snapEnabled`, `translateStep`, `rotateStepDeg` and `setDragReadout`.
- Produces:
```ts
// src/engine/fineGizmo.ts — one per gizmo; pure apart from three math
export interface FineDrag {
  start(object: THREE.Object3D, mode: 'translate' | 'rotate' | 'scale', pointerPx: { x: number; y: number }, objectCentrePx: { x: number; y: number }): void
  /** After three has applied its raw change to `object`: rewrites the object's position (translate) or quaternion (rotate) and returns the readout change. */
  update(object: THREE.Object3D, ctx: { pointerPx: { x: number; y: number }; fine: boolean; snap: boolean; moveStep: number; turnStepRad: number; axis: string | null; rotationAxisWorld: THREE.Vector3; eyeWorld: THREE.Vector3 }): DragChange | null
  /** A move's change from the start as the object is now (world space, after the bounds held it): what the readout shows. Null outside a move. */
  movedSoFar(object: THREE.Object3D): DragChange | null
  end(): void
}
export function fineDrag(): FineDrag
```
- As built (rulings R7, R8): `ctx.axis` is three's handle name ('X', 'Y', 'Z', 'E', 'XYZE', …), so the trackball (XYZE) can be told from a ring; `rotationAxisWorld` is the world axis of the handle (E: the eye); moves are scaled and snapped per world axis; `movedSoFar` gives the readout's move after `holdInBounds`. Exported type: `FineDragContext`. The gizmo pointer is recorded in one place, `editorGizmoPointer(canvas, record)` in `src/engine/views/pointer.ts` (`GizmoPointer`: `editorPx`, `page`, `shift`, `ctrl`); Task 3 offsets the page point there (ruling R1).

- [ ] **Step 1: Write the failing unit tests** in `fineGizmo.test.ts`, with real three objects and no renderer:
  - **Translate, plain.** Start at (1.23, 0, 0); three moved it to (1.53, 0, 0) → update(fine false, snap false) leaves 1.53, and the change is `{move, x 0.30}`.
  - **Translate, Fine from the start.** Raw (1.53) → 1.26.
  - **Translate, Snap 0.1.** Raw 1.29 → 1.33; raw 1.27 → 1.23.
  - **Fine toggled mid-drag.** Raw 1.43 (fine off) → 1.43; then raw 1.53 (fine on) → 1.44.
  - **Rotate about world Y with the eye above (+Y).** The pointer sweeps +90° counter-clockwise on screen around the centre. The object turns +90° about +Y (counter-clockwise seen from above). With the eye below, the turn reverses (sign = sign(axis · eye)). With Fine from the start, it turns +9°. With Snap 15°, a +50° sweep gives +45°.
  - **Turns are relative to the start quaternion.** An object turned 30° about X first, then turned about the local axis, keeps the 30°.
  - **Scale mode.** It returns null and leaves the object as three set it (scale is unchanged by this plan).
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement `fineDrag()`.**
  - Translate: per-axis `dragScaler` on (raw − start), then `snapRelative` per axis.
  - Rotate: an `angleTracker` on the pointer in editor-view pixels, × `TURN_GAIN`, × sign(rotationAxisWorld · eyeWorld), then the scaler, then `snapRelative` with `turnStepRad`. The result is the start quaternion premultiplied by the rotation about `rotationAxisWorld` (world space, as three does in world space; for local space use three's `rotationAxis` already in the right space, as three-stdlib's pointerMove does).
  - For axis `XYZE` (the trackball), keep three's rotation and apply only Fine (scale its angle from the start) and no snap.
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Wire it into `Gizmo.tsx`.**
  - Pass `translationSnap={null}` and `rotationSnap={null}` to TransformControls.
  - Wrap `getPointer` (it already maps to the editor view) so the latest pointer position in editor-view pixels is kept, together with `shiftKey` and `ctrlKey || metaKey`.
  - On `onMouseDown`, call `fineDrag.start(...)`, with the object's world centre projected to editor-view pixels.
  - In `onObjectChange`, call `update` **before** `holdInBounds` and `aimLive`. Pass `fine = fineEnabled || shift` and `snap = snapEnabled || ctrl`. Then `setDragReadout(formatDragReadout(change, fine, snap), pointer)`.
  - On `onMouseUp`, call `end()`, then `setDragReadout(null)`, then `commitTransform` (unchanged: one undo step).
  - `rotationAxisWorld` and `eyeWorld` come from the controls' public `rotationAxis` and `eye` fields.
- [ ] **Step 6: e2e in `gizmo.spec.ts`** (three device projects). Each test is named by what it pins:
  - **"a Fine drag moves a tenth"**: a box at x = 0. A drag of its X arrow that moves it 0.5 m without Fine moves it 0.05 m (±0.01) with Fine on.
  - **"Snap counts from 1.23 m"**: the box at x = 1.23 (drawer), Snap on with step 0.1. Every position during the drag satisfies (x − 1.23) / 0.1 ≈ integer.
  - **"a turn follows the finger"**: with the rotate mode, a drag sweeping about 90° around the gizmo's centre on screen turns the box by 90° ± 10°. With Fine, 9° ± 2°.
  - **"the readout shows during the drag and goes after"**: `role=status` contains `along X` mid-drag, and is gone after the release.
  - **"an aimed camera moved with Fine still faces its target"** (Review Focus 5).
  - **"one undo step per Fine drag"**.
- [ ] **Step 7: Run gizmo, aim, camera, lights and editing on the three device projects.** Expected: PASS.
- [ ] **Step 8: Commit.** `feat(gizmo): Fine, snapping from the start, a turn that follows the finger, and a live readout`

### Task 3: Wider grab areas and the near-miss press

**Files:**
- Create: `src/engine/gizmoPickers.ts`, `src/engine/gizmoPickers.test.ts`
- Modify: `src/engine/Gizmo.tsx`, `src/engine/gizmoPress.ts`
- Modify: `e2e/gizmo.spec.ts`

**Interfaces:**
```ts
// src/engine/gizmoPickers.ts
export const PICKER_WIDTH = { touch: 2.5, mouse: 1.5 } as const
export const NEAR_MISS_PX = { touch: 24, mouse: 10 } as const
/** Replaces the picker geometries of three-stdlib's TransformControlsGizmo (`gizmo.picker.translate|rotate|scale`) with widened ones:
 *  arrow cylinders radius 0.2 × k, rotate tori tube 0.1 × k, plane pickers × min(k, 1.5). Idempotent per gizmo and factor. */
export function widenPickers(gizmo: { picker: Record<'translate' | 'rotate' | 'scale', THREE.Object3D> }, k: number): void
/** Pixel offsets to try, nearest first: the press point itself, then rings at r/3, 2r/3 and r with 8, 12 and 16 directions. */
export function nearMissProbes(radiusPx: number): { dx: number; dy: number }[]
```

- [ ] **Step 1: Failing unit tests.**
  - `widenPickers` on a real `TransformControls` gizmo (three-stdlib, no renderer): after k = 2.5, the translate X picker's geometry parameter `radiusTop` is 0.5; the rotate X picker's `tube` is 0.25. Calling it twice changes nothing more.
  - `nearMissProbes(24)`: the first probe is (0,0), the list is sorted by distance, the last distance is 24, and there are 37 probes.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement both.**
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Wire.**
  - Call `widenPickers(controls.gizmo, coarse ? 2.5 : 1.5)` when the controls mount.
  - Make the visible handles a little thicker: `size` goes 1.5 → 1.6 on touch and stays 1 on mouse.
  - Extend `orientPlaneBeforePress`'s wrapped `pointerDown` (or wrap `pointerHover` the same way). When the press hits no handle, try `nearMissProbes(NEAR_MISS_PX[...])`: re-run the control's hover pick at each probe (via the wrapped `getPointer` offset) until one sets `axis`.
  - If one hits, the offset is kept for the rest of the drag, so the handle stays under the finger's relative motion. If none hits, behave as today.
  - The press then counts as taken (`claimTap`), so the selection is unchanged.
- [ ] **Step 6: e2e (three device projects).**
  - **"a press just off the X arrow grabs it and keeps the selection"**: a box selected and a second box behind its X arrow on screen. A press 16 px (touch) / 8 px (mouse) beside the arrow's middle, then a drag, moves the selected box along X. The selection is still the first box.
  - **"a tap beyond the radius selects what is under it"**: 40 px off, as today.
- [ ] **Step 7: Run gizmo, ring, editing, stages and m3-acceptance on the three device projects.** Expected: PASS.
- [ ] **Step 8: Commit.** `feat(gizmo): wider grab areas, and a press near a handle grabs it`

### Task 4: The plan, docs and checklist

**Files:**
- Modify: `src/core/view/plan.ts` (`movedOnPlan`, `yawFromHandle` callers), `src/engine/plan/PlanControls.tsx`, `src/ui/plan/PlanOverlay.tsx` (the object drag and the rotate handle; not wall corners)
- Modify: `src/core/view/plan.test.ts`, `e2e/plan.spec.ts`
- Modify: `docs/manual-checks/m3-tablet.md`, `docs/known-limitations.md`, the product spec's section 21 (one line per ruling)

**Interfaces:**
- Consumes: Task 1's `dragScaler`, `snapRelative`, `formatDragReadout` and `setDragReadout`.
- Changes: `movedOnPlan(start, from, to, mpp, snapStep)` becomes
  ```ts
  export function movedOnPlan(start: PlanPoint, from: {x:number;y:number}, to: {x:number;y:number}, mpp: number, opts: { snapStep: number | null; scale: { x: DragScaler; z: DragScaler }; fine: boolean }): PlanPoint
  ```
  and the rotate handle uses `angleTracker` around the object's plan centre (screen px) with `snapRelative` from the start yaw.

- [ ] **Step 1: Failing unit tests in `plan.test.ts`.**
  - A 100 px drag at 0.01 m/px moves 1 m; with Fine, 0.1 m.
  - Snap 0.1 from (1.23, 0.5) with a 0.37 m drag gives 1.63 (not 1.6).
  - The rotate handle swept 90° turns the yaw by 90°; with Fine, 9°; with Snap 15° from a start yaw of 7°, a 50° sweep gives 52°.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
  - `fine = fineEnabled || shiftKey`; `snap = snapEnabled || ctrlKey || metaKey`.
  - Set the readout during the drag and clear it at the release.
  - Wall corners keep `snapWallPoint` and `WALL_ANGLE_STEP_DEG` unchanged.
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: e2e in `plan.spec.ts` (three device projects).**
  - **"a Fine drag in the plan moves a tenth"**.
  - **"Snap in the plan counts from the start"**.
  - **"the rotate handle with Fine turns a tenth"**.
  - **"one undo step each"**.
- [ ] **Step 6: Docs.**
  - **m3-tablet.md:** a part K, "Fine moves and turns", with steps for the iPad:
    1. Fine on: move the camera by a few cm with the arrow.
    2. Turn it by a few degrees with the ring.
    3. Grab an arrow by pressing just beside it.
    4. Snap on: move from 1.23 m in 10 cm steps.
    5. The same in the plan.

    Each step has a Pass/Fail row and a "felt: fine enough / still coarse" note.
  - **known-limitations.md:** the trackball (free) turn gets Fine but no snap.
  - **Section 21:**
    - snap off by default and counted from the start;
    - Fine = 0.1;
    - turn gain 1:1 swept angle.
- [ ] **Step 7: Run unit, typecheck and lint, then plan, walls, aim, gizmo, stages and m3-acceptance on the three device projects.** Expected: PASS.
- [ ] **Step 8: Commit.** `feat(plan): Fine and snapping from the start for plan drags and the rotate handle; tablet check part K`
