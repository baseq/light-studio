# Size in Metres Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Props and models are sized in metres (Width, Depth, Height) in the drawer, and a typed size or a Scale-handle drag keeps the object's lowest point where it was.

**Architecture:** Scenes keep storing `transform.scale`. A pure core module turns a shape's local box and a scale into a size, and shifts a changed transform so its lowest world point keeps its height. The drawer and the gizmo both call it; models publish their loaded local box through the model status store.

**Tech Stack:** React 19, React Three Fiber, three, zustand + immer, vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-01-size-in-metres-design.md`

## Global Constraints

- No file format change: `transform.scale` stays the stored value (spec rule 5).
- Field labels exactly "Width", "Depth", "Height" (order Width, Depth, Height = local X, Z, Y); row title "Size (m)". A plane shows Width and Height only.
- A size below `MIN_SCALE` × the shape's base size on that axis is refused (spec rule 4).
- One undo step per typed field and per gizmo drag; a no-change commit adds none.
- e2e: one Playwright process at a time, low priority, ≤ 6 workers; never touch port 5173.

## Review Focus

1. A turned object (e.g. Rotation X 90°): its lowest point is a corner of its turned box, not `position.y − height/2`; typing a size must keep that corner's height. → Task 1 test "keeps the lowest point of a turned box".
2. A child of a scaled/turned parent: the shift is in world Y, converted to the parent's space. → Task 1 test "keeps the lowest point of a child of a turned, scaled parent".
3. A model before its file loads: the Size fields are disabled with a dash, never NaN or 0. → Task 2 test "a loading model shows dashes".
4. A size typed in a shot (an override): the shift is computed from the resolved (shot) transform. → Task 1 tests take a resolved transform; Task 2 test "a size typed in a shot keeps the bottom in that shot".
5. Bounds: an object near the ceiling grown taller is still held by `setTransform`'s bounds clamp of its origin (unchanged behaviour); no test beyond the existing ones.

---

### Task 1: Size maths in core

**Files:**
- Create: `src/core/scene/size.ts`
- Test: `src/core/scene/size.test.ts`

**Interfaces:**
- Produces:
  - `type LocalBox = { min: Vec3; max: Vec3 }`
  - `propLocalBox(shape: PropShape): LocalBox` — box, cylinder, sphere: ±0.5 on every axis; plane: ±0.5 on X and Y, 0 on Z.
  - `sizeOf(box: LocalBox, scale: Vec3): Vec3` — `(max − min) × scale` per axis.
  - `scaleForSize(box: LocalBox, axis: 'x' | 'y' | 'z', metres: number): number | null` — the scale giving that size; null when the box has no extent on that axis or the result is below `MIN_SCALE`.
  - `lowestWorldY(doc, shotId, parentId, t: Transform, box: LocalBox): number` — the min world Y of the box's 8 corners under `t` then the parent chain (`parentToWorld`).
  - `keepBottom(doc, shotId, parentId, before: Transform, after: Transform, box: LocalBox): Transform` — `after` with its position moved along world Y (converted with `worldToParent`/`parentToWorld`) so `lowestWorldY(after') === lowestWorldY(before)`; world X/Z of the origin unchanged.

- [ ] **Step 1: Write the failing tests** (`size.test.ts`), each with `toBeCloseTo(…, 9)`:
  - `sizeOf(propLocalBox('box'), {x:1.6,y:0.75,z:0.8})` → `{1.6, 0.75, 0.8}`; plane → z 0.
  - `scaleForSize(propLocalBox('box'), 'y', 0.75)` → 0.75; plane `'z'` → null; `0.0005` → null.
  - "keeps a box on the floor": before `{pos y 0.5, scale 1}`, after scale y 0.75 → position y 0.375, x/z unchanged.
  - "keeps a box on a table": before y 1.25 (bottom 0.75), after scale y 0.5 → y 1.0.
  - "keeps the lowest point of a turned box": rotation 90° about X, scale {1,1,2} → {1,1,1}: lowest point stays at its before value.
  - "keeps the lowest point of a child of a turned, scaled parent": parent at y 1 scaled 2 and turned 90° about Z; child box resized; `lowestWorldY` before == after.
- [ ] **Step 2: Run** `npx vitest run src/core/scene/size.test.ts` — Expected: FAIL (module not found).
- [ ] **Step 3: Implement** `src/core/scene/size.ts` with the signatures above (rotate corners with the project's `rotateVector`).
- [ ] **Step 4: Run** the same — Expected: PASS.
- [ ] **Step 5: Commit** `feat(size): size and keep-the-bottom maths for props and models`.

### Task 2: Size (m) in the drawer

**Files:**
- Modify: `src/engine/assets/assetCache.ts` (template gets `box: THREE.Box3` beside `size`), `src/engine/assets/modelStatus.ts` (ready status gains `box: LocalBox`), `src/engine/ModelMesh.tsx` (publishes it)
- Create: `src/ui/SizeFields.tsx`
- Modify: `src/ui/InspectorPanel.tsx` (Scale row and `ModelSize` replaced by `<SizeFields>`)
- Tests: `src/ui/InspectorPanel.test.tsx`, `src/engine/ModelMesh.test.tsx`, e2e specs that type `Scale X/Y/Z` (acceptance, aimLock, camera, gizmo, lights, m3-acceptance), `src/ui/CameraSection.test.tsx`, `src/ui/LightSection.test.tsx` (they assert no Scale fields: assert no Width field too)

**Interfaces:**
- Consumes: Task 1's `propLocalBox`, `sizeOf`, `scaleForSize`, `keepBottom`.
- Produces: `ModelStatus` ready = `{ state: 'ready'; size; box: LocalBox }`; `SizeFields({ node, disabled })`.

- [ ] **Step 1: Failing tests** in `InspectorPanel.test.tsx`:
  - "a box shows Size (m) with Width, Depth, Height of 1 and no Scale fields".
  - "typing Height 0.75 on a box on the floor makes it 0.75 m tall resting on the floor in one undo step" (scale y 0.75, position y 0.375; one undo restores both).
  - "a plane shows Width and Height only".
  - "a size below the minimum is refused" (Width `0.0001` leaves scale 1).
  - "a loading model shows dashes and disabled fields"; "a loaded model's Width is its loaded size × scale".
  - "a size typed in a shot keeps the bottom in that shot".
  - `ModelMesh.test.tsx`: the ready status carries the loaded `box`.
- [ ] **Step 2: Run** `npx vitest run src/ui/InspectorPanel.test.tsx src/engine/ModelMesh.test.tsx` — Expected: FAIL.
- [ ] **Step 3: Implement.** `SizeFields` reads the resolved transform; box = `propLocalBox(shape)` or the model status `box`; commits `keepBottom(…, before, {…t, scale}, box)` through `commitNodeTransform`. Number fields as the Rotation row's (`NumberField`), 2-decimal display as the other fields.
- [ ] **Step 4: Run** unit tests — Expected: PASS. Update the e2e specs' `Scale` uses to sizes (aimLock's table: Height 0.75 only, drop its Position Y fill; gizmo's scale test reads `Width`).
- [ ] **Step 5: Run** `npm test`, `npm run lint`, `npm run typecheck` — Expected: all clean. Commit `feat(size): Size (m) replaces Scale in the drawer, keeping the bottom where it was`.

### Task 3: Scale handles keep the bottom; e2e and docs

**Files:**
- Modify: `src/engine/commitTransform.ts` (add `holdBottom(id, object, start: Transform)`), `src/engine/Gizmo.tsx` (records the start transform on mouseDown in scale mode; calls `holdBottom` in `onObjectChange` when `shown === 'scale'`)
- Test: `src/engine/commitTransform.test.ts` (or the existing gizmo unit test file), `e2e/size.spec.ts` (new)
- Docs: `docs/manual-checks/m3-tablet.md` (step K10), `docs/ux-reviews/2026-12-01-ipad-ux-review.md` (M2 marked fixed)

**Interfaces:**
- Consumes: Task 1's `keepBottom`; Task 2's model status `box`.
- Produces: `holdBottom(id: string, object: THREE.Object3D, start: Transform): void` — sets `object.position` from `keepBottom(doc, shot, parentId, start, readTransform(object), box)`; does nothing for nodes that are not props or loaded models.

- [ ] **Step 1: Failing unit test:** "holdBottom moves a box scaled to 0.5 in Y from y 0.5 to y 0.25"; "holdBottom leaves a light alone".
- [ ] **Step 2: Run** — Expected: FAIL.
- [ ] **Step 3: Implement** `holdBottom` and the Gizmo wiring.
- [ ] **Step 4: e2e `size.spec.ts`:**
  - "the review's table: Width 1.6, Depth 0.8, Height 0.75 gives a 1.6 × 0.75 × 0.8 m box resting on the floor" (position y 0.375 via `sceneNodes`).
  - "a Scale-handle drag on Y keeps a box's bottom on the floor, in one undo step" (`dragGizmoHandle(page, id, 'Y', …)`; afterwards position.y − scale.y/2 ≈ 0).
- [ ] **Step 5: Run** `npx vitest run` for the unit test, then `npm run e2e:changed` — Expected: PASS. Then `npm run e2e:quick` — Expected: 0 failed.
- [ ] **Step 6: Commit** `feat(size): Scale handles keep the bottom where it was; size e2e and docs`.
