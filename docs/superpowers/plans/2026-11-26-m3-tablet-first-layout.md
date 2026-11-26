# M3 Tablet-First Layout Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the desktop-style toolbar and side panels with one touch-first layout on every device (a stage switch, press-and-hold rings, a settings drawer), add an overhead Plan view with target-dot aiming and a side view, add simple walls, and give the Camera stage a camera-first layout.

**Architecture:** The new screen is built alongside the current one behind a device setting and replaces it in the last task. The Plan view is the existing editor view rendered with an orthographic camera looking straight down, plus a DOM/SVG overlay for handles, symbols and labels (the way the M2 frame guides are drawn); it shares the scene, selection, loading, undo and the view layout. Targets and walls extend the scene document to version 5.

**Tech Stack:** Vite, React 19, TypeScript strict, three.js 0.187 via React Three Fiber 9 and drei 10, Zustand + Immer, Zod 4, Tailwind + shadcn/ui, Vitest, Playwright (Chromium on the GPU; projects desktop, ipad, android-tablet, lan, memory).

**Spec:** `docs/superpowers/specs/2026-11-26-m3-tablet-first-layout-design.md` (approved 2026-11-26), extending `docs/superpowers/specs/2026-11-11-scene-builder-design.md`.

## Global Constraints

- One layout on every device; no separate desktop layout.
- Every action reachable by touch alone; every control at least 44 points.
- Keyboard shortcuts keep working (W/E/R, Delete, Ctrl+Z / Ctrl+Shift+Z and the rest in `src/ui/useShortcuts.ts`); every ring action is also reachable without press-and-hold (the "+" button, right-click on desktop).
- The current layout stays the default until Task 7; until then the new one is reached with `?layout=new` or the scene-menu toggle, and the current layout's tests keep passing.
- An idle scene renders zero frames; one undo step per gesture; layers as in the product spec (`src/core` pure; `ui` never imports `storage` or `app`); no `eslint-disable`.
- Lighting, exposure, optics, depth of field and false colour are unchanged; every M0 to M2 accuracy test keeps passing.
- Plan positions agree with the 3D scene: an object's plan position is its world X/Z exactly (the same transform, an orthographic projection).
- Testing (owner's rule): in fix rounds run only the touched e2e specs on desktop, ipad and android-tablet, at `nice -n 10`, one Playwright process at a time; the complete `npm run e2e` once at the end of each task (the controller runs it) and before merging. No WebKit project (owner's decision).
- iPad checks are the owner's, over the dev server at the PC's Tailscale IPv4 address and plain HTTP; they happen after Task 2 and after Task 3.
- Commits end with: `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`

## Review Focus

- **A held finger versus an orbit or a drag:** a finger that moves more than the wobble allowance before the hold time orbits (or drags) and never opens a ring; a finger held still opens the ring and the orbit it may have started does not move the view. Test in Task 1.
- **A ring near an edge, or with the drawer open:** the ring is shifted so it lies entirely inside the visible scene area, never under the drawer or off screen. Test in Task 1.
- **Degenerate aim:** a target at the object's own position, or straight above or below it, gives a finite orientation (no NaN, no flip) and the object stays usable. Test in Task 4.
- **A zero-length or overlapping wall:** a tap without a drag in wall mode creates nothing (or ends the chain); a chain that crosses itself is allowed and renders. Test in Task 5.
- **Desktop right-click:** right-click on the scene opens the ring and never the browser's context menu; on touch, the long-press callout or text selection never appears. Test in Task 1.

---

### Task 1: Press-and-hold and the ring

**Files:**
- Create: `src/ui/ring/ringLayout.ts`, `src/ui/ring/ringLayout.test.ts`, `src/ui/ring/Ring.tsx`, `src/ui/ring/Ring.test.tsx`
- Create: `src/engine/hold.ts`, `src/engine/hold.test.ts`
- Modify: `src/engine/Viewport.tsx` (install the hold detector on the viewport root), `src/engine/E2EHook.tsx` (expose the last hold), `e2e/helpers.ts` (add `holdAt`)
- Test: `e2e/ring.spec.ts`

**Interfaces:**
- Produces (core-free, in `src/ui/ring/ringLayout.ts`): `type RingItem = { id: string; label: string; icon?: string; disabled?: boolean }`; `ringLayout(count: number, centre: { x: number; y: number }, area: { x: number; y: number; width: number; height: number }, radius: number): { centre: { x: number; y: number }; positions: { x: number; y: number }[] }`: items evenly spaced clockwise from 12 o'clock; the returned centre is moved inwards so a circle of `radius + 32` lies inside `area`.
- Produces (`src/ui/ring/Ring.tsx`): `<Ring label: string; items: RingItem[]; at: { x: number; y: number }; area: Rect; onPick(id: string): void; onClose(): void; activePointerId?: number />`: a `role="menu"` with `role="menuitem"` buttons whose accessible names equal the item labels; slide-to-pick while `activePointerId` is down (release over an item picks it; release elsewhere leaves the ring open for a tap); Escape and a tap outside close it; rendered at page level like `Popup` (portal, z-40 over a backdrop at z-30).
- Produces (`src/engine/hold.ts`): `HOLD_MS = 400`, `HOLD_SLOP_PX = 10`; `type HoldEvent = { pointerId: number; client: { x: number; y: number }; nodeId: string | null; floorPoint: { x: number; y: number; z: number } | null; button: 'touch' | 'right' | 'hold-mouse' }`; `createHoldDetector(el: HTMLElement, pick: (clientX: number, clientY: number) => { nodeId: string | null; floorPoint: Vec3 | null }, onHold: (e: HoldEvent) => void, release: (pointerId: number) => void): () => void`. On hold it calls `release(pointerId)` so the orbit controls and gizmo drop that pointer (through the existing `gesturePointers` release path), suppresses the click and the context menu, and sets `touch-callout: none` / `user-select: none` on the viewport.
- Produces (`e2e/helpers.ts`): `holdAt(page: Page, p: Point, ms = 600): Promise<void>` (touch on touch projects: a touchscreen press held still; desktop: a right-click).

- [ ] **Step 1: Write the failing unit tests**
  - `ringLayout.test.ts`: `ringLayout(8, c, area, 120)` gives 8 positions at distance 120 from the centre, the first straight above; a centre 20 px from the left edge of `area` comes back moved right to `area.x + 152`; a centre in the middle is unchanged.
  - `hold.test.ts` (fake timers, a synthetic element): a pointerdown held 400 ms with moves under 10 px fires `onHold` once with the pick result and calls `release` with its id; a move of 11 px before 400 ms fires nothing; a pointerup before 400 ms fires nothing; a `contextmenu` event fires `onHold` at once with `button: 'right'` and is `preventDefault`-ed; a second finger going down cancels a pending hold (pinch).
  - `Ring.test.tsx`: items render as menuitems with the labels as names; tapping one calls `onPick` with its id; a pointerup over an item while `activePointerId` is down picks it; Escape calls `onClose`.
- [ ] **Step 2: Run them and see them fail** — `npx vitest run src/ui/ring src/engine/hold.test.ts`; expected: modules not found.
- [ ] **Step 3: Implement `ringLayout`, `Ring` and `createHoldDetector`**, and install the detector in `Viewport.tsx` for the editor rectangle only (holds in the camera view are ignored, as all input there is). `pick` uses the existing raycast against registered objects and the floor plane y = 0. The editor store gets `ring: { kind: 'add' | 'object'; at: { x: number; y: number }; nodeId: string | null; floorPoint: Vec3 | null; pointerId: number | null } | null` and `openRing` / `closeRing`; no layout renders it yet except the test page in Step 5.
- [ ] **Step 4: Run the unit tests and see them pass.**
- [ ] **Step 5: E2E `e2e/ring.spec.ts`** (with `?layout=new`, where Task 2's shell will render the ring; until Task 2 lands, render `<Ring>` from `ring` state in a minimal `NewLayoutStub` mounted only for `?layout=new`): a hold on empty floor opens a ring named "Add" and the editor camera did not move (compare `cameraPose` before and after); a drag that starts with an 11 px move orbits and opens no ring; a hold near the left edge opens a ring wholly inside the canvas; on desktop a right-click opens the ring and `page.on('dialog')`/context-menu events show no native menu (assert the `contextmenu` event's `defaultPrevented`). Run on desktop, ipad, android-tablet.
- [ ] **Step 6: Commit** — `feat(ui): press-and-hold and the ring`

---

### Task 2: The stage screen behind a setting

**Files:**
- Create: `src/ui/stage/StageShell.tsx`, `src/ui/stage/StageSwitch.tsx`, `src/ui/stage/ScenePill.tsx`, `src/ui/stage/Drawer.tsx`, `src/ui/stage/stageRings.ts`, `src/ui/stage/stageRings.test.ts`, `src/ui/stage/StageShell.test.tsx`, `src/ui/stage/layoutSetting.ts`, `src/ui/stage/layoutSetting.test.ts`
- Modify: `src/store/editorStore.ts` (stage state), `src/ui/AppShell.tsx` (choose the shell), `src/ui/SceneMenu.tsx` (the layout toggle), `src/ui/InspectorPanel.tsx` (export its sections for the drawer without the panel frame), `src/ui/useShortcuts.ts` (nothing removed; add `1`/`2`/`3` for the stages)
- Test: `e2e/stages.spec.ts`

**Interfaces:**
- Consumes: Task 1's `Ring`, `ringLayout`, `HoldEvent`, the editor store's `ring` state.
- Produces (`src/store/editorStore.ts`): `type Stage = 'set' | 'light' | 'camera'`; `stage: Stage` (default `'set'`); `setStage(s: Stage): void`; `drawer: 'closed' | 'open'`; `setDrawer(d)`; `editorProjection: 'perspective' | 'plan'` (default `'perspective'`, used by Task 3); `projectionByStage: Record<Stage, 'perspective' | 'plan'>` (defaults `set: 'plan'`, `light: 'perspective'`, `camera: 'perspective'`; `setStage` applies the remembered projection; changing projection updates the stage's entry). Stage and drawer state are not saved in the scene document and are not undoable.
- Produces (`src/ui/stage/stageRings.ts`): `addRingItems(stage: Stage): RingItem[]` and `objectRingItems(node: SceneNode, isActiveCamera: boolean): RingItem[]`, plus `runRingItem(id: string, ctx: { floorPoint: Vec3 | null; nodeId: string | null }): void` that calls today's actions (`addProp`, `addLight`, `addCamera`, `addReferenceSphere`, `duplicateSelected`, `deleteSelected`, `dropSelectedToFloor`, `lookThrough`, the gizmo mode setters, visibility) and the new ones later tasks add. Item labels are exactly today's control names: "Box", "Sphere", "Cylinder", "Plane", "Import model", "Grey ball", "Chrome ball", "Practical bulb", "Small LED panel", "Large soft box", "Fresnel spot", "Sun", "Moon", "Camera", "Environment", "Move", "Rotate", "Scale", "Duplicate", "Delete", "Drop to floor", "Hide", "Settings", "Look through", "Depth of field", "False colour", "Editor view", "Camera view", "Split view", "Quality", plus "Layout view" / "Lit view" / "Clay view" for the Light stage's view mode. Ring contents per stage are the spec's table in 7.2 (Wall arrives in Task 5, Aim in Task 4).
- Produces (`src/ui/stage/layoutSetting.ts`): `type LayoutChoice = 'classic' | 'stages'`; `readLayoutChoice(search: string, storage: Storage | null): LayoutChoice` (`?layout=new` wins, then `localStorage['light-studio:layout']`, then `'classic'`); `writeLayoutChoice(c: LayoutChoice, storage: Storage | null): void`.
- Produces (screen): fixed controls only: top left the scene pill (scene name opening today's scene menu, Undo, Redo, the save status); top centre the stage switch `role="radiogroup"` named "Stage" with radios "Set", "Light", "Camera"; top right the "Plan"/"3D" switch (`role="radiogroup"` named "View"; "Plan" disabled with the visible reason "Coming in this milestone" until Task 3) and an "Objects" button opening today's `HierarchyPanel` in a sheet; bottom right a round "Add" button that opens the stage's add ring at its own position. The drawer (`role="complementary"` named "Settings") slides in from the right on selection with today's inspector sections in one column, a handle to tuck it away (swipe right or tap the handle), and becomes a bottom sheet when the window is narrower than 700 px in portrait. In the Light stage with nothing selected the drawer can show "Environment" (today's `EnvironmentPanel`); in the Camera stage with nothing selected, the active camera's settings. The banner area and modal dialogs work as in `AppShell`.

- [ ] **Step 1: Write the failing unit tests** — `layoutSetting.test.ts` (the three sources and their order; storage unavailable → `'classic'`); `stageRings.test.ts` (each stage's add items in the table's order; a light's object ring has "Look through" only when it is a camera; "Scale" absent for lights, cameras and, later, walls; `runRingItem('Box', { floorPoint: {x: 1, y: 0, z: 2} })` adds a box standing on the floor at x 1, z 2 in one undo step); `StageShell.test.tsx` (the stage radios switch `stage`; selecting a node opens the drawer with its Name field; tucking the drawer leaves the selection; nothing selected in Light shows the Environment entry).
- [ ] **Step 2: Run them and see them fail.**
- [ ] **Step 3: Implement the store state, `layoutSetting`, `stageRings`, the shell components, and the switch in `AppShell`** (`readLayoutChoice` once at start; the scene menu gets "Use the new layout" / "Use the classic layout", which writes the choice and reloads). Items added from a ring are placed at `floorPoint` when it is known (today's `add*` actions gain an optional `at?: Vec3` parameter: same placement rules otherwise).
- [ ] **Step 4: Run the unit tests and see them pass.**
- [ ] **Step 5: E2E `e2e/stages.spec.ts`** on the three device projects with `?layout=new`: add a box, a Fresnel and a camera through holds and through the Add button; select the box, change its colour in the drawer, tuck and reopen the drawer; hold the box and Duplicate, then Delete (one undo step each); switch stages and check the rings' contents; the whole page has no element narrower or shorter than 44 px among interactive controls (query buttons and inputs, measure); the existing specs, which run without `?layout=new`, still pass.
- [ ] **Step 6: Screenshots** on the three projects (landscape and portrait) of each stage with a ring open and the drawer open; look at them and fix overlaps.
- [ ] **Step 7: Commit** — `feat(ui): the stage screen with rings and a settings drawer, behind a setting`
- [ ] **Step 8: Owner checkpoint 1** (controller): the owner opens `http://<tailscale-ip>:5173/?layout=new` on the iPad and checks hold timing, the rings and the drawer. Their findings are fixed before Task 3.

---

### Task 3: The Plan view

**Files:**
- Create: `src/core/view/plan.ts`, `src/core/view/plan.test.ts`, `src/engine/plan/PlanCamera.tsx`, `src/engine/plan/PlanControls.tsx`, `src/engine/plan/planLook.ts`, `src/engine/plan/planLook.test.ts`, `src/ui/plan/PlanOverlay.tsx`, `src/ui/plan/PlanOverlay.test.tsx`
- Modify: `src/engine/Viewport.tsx`, `src/engine/views/ViewLayout.tsx` (the editor rectangle renders with the plan camera when `editorProjection === 'plan'`), `src/engine/E2EHook.tsx` (`planPointAtWorld`, `planZoom`), `src/ui/stage/StageShell.tsx` (enable "Plan")
- Test: `e2e/plan.spec.ts`

**Interfaces:**
- Consumes: `editorProjection`, `stage` from Task 2.
- Produces (`src/core/view/plan.ts`, pure): `type PlanView = { centre: { x: number; z: number }; metresPerPixel: number }`; `planToScreen(v: PlanView, rect: Rect, p: { x: number; z: number }): { x: number; y: number }` and `screenToPlan(...)`, exact inverses, +X to the right and +Z down the screen (looking down with north = −Z at the top); `fitPlan(boxes: { minX: number; maxX: number; minZ: number; maxZ: number }[], rect: Rect, marginPx = 48): PlanView` (an empty scene gives a 10 m wide view centred on the origin); `clampPlanZoom(mpp: number): number` (0.002 to 0.2 m per pixel); `snapPlanPoint(p, step: number): {x, z}` (the editor store's translate step); `yawFromHandle(centre, handle): number` (radians, snapped to the rotate step when snapping is on); `scaleBarLength(mpp: number, maxPx: number): { metres: number; px: number }` (1, 2 or 5 × 10^n m).
- Produces (engine): `PlanCamera` is an `OrthographicCamera` looking straight down (up = −Z), driven by the `PlanView` in the editor store (`planView: PlanView`, `setPlanView`); `PlanControls`: one-finger drag on empty space pans; pinch and mouse wheel zoom about the fingers/cursor; no rotation. Entering Plan the first time per scene calls `fitPlan` over the registered objects' bounds. `planLook` gives the plan its style: flat unlit greys with dark outlines for objects (a material override applied only to the plan render, like clay), the grid as a paper grid, no shadows, no environment.
- Produces (`src/ui/plan/PlanOverlay.tsx`): SVG over the editor rectangle: a symbol and name for each light (circle with rays) and camera (body with a field-of-view wedge from `horizontalFovDeg` and a focus arc at `focusDistance`); the selection outline; while dragging, the distance in metres to the nearest other object's bounds; a rotate handle (a dot 40 px outside the selected object's bounds) that sets yaw by `yawFromHandle`; a scale bar bottom left.
- Dragging in the plan: a drag that starts on an object moves it on the floor plane (its height kept), snapped by `snapPlanPoint` when snapping is on, one undo step per drag; a drag on empty space pans.

- [ ] **Step 1: Write the failing unit tests** — `plan.test.ts`: `screenToPlan(planToScreen(p)) === p` to 1e-9 for random points and views; `fitPlan` of one 2 m box in an 800×600 rect gives a view whose box spans 800 − 96 px or 600 − 96 px, whichever binds; `clampPlanZoom` limits; `scaleBarLength(0.01, 150)` is 1 m at 100 px; `yawFromHandle` for a handle due east is −π/2 and snaps to 15° steps. `PlanOverlay.test.tsx`: a camera with 50 mm on full frame draws a wedge of 39.6°; a light's name label renders.
- [ ] **Step 2: Run and see them fail.**
- [ ] **Step 3: Implement** the core functions, `PlanCamera`, `PlanControls`, `planLook`, the overlay and plan dragging. The gizmo is not shown in Plan (moving and turning are the direct drags and the rotate handle).
- [ ] **Step 4: Run the unit tests and see them pass.**
- [ ] **Step 5: E2E `e2e/plan.spec.ts`** on the three projects with `?layout=new`: switch to Plan; a box at (1, 0, 2) is drawn where `planPointAtWorld` says, and its pixel centroid in a screenshot is within 1 px of it; drag the box 100 px right: its X grows by exactly 100 × metresPerPixel (snap off) and it moved in 3D too; the rotate handle turns it 90° in one undo step; pinch zooms about the fingers (the world point under the midpoint stays under it within 1 px); idle renders zero frames in Plan.
- [ ] **Step 6: Screenshots** of the plan with boxes, a light and a camera; check the look reads as a plan.
- [ ] **Step 7: Commit** — `feat: an overhead Plan view of the scene`
- [ ] **Step 8: Owner checkpoint 2** (controller): dragging, pinch and pan in the plan on the iPad.

---

### Task 4: Targets, aiming and the side view (scene version 5)

**Files:**
- Modify: `src/core/schema/types.ts` (`SCENE_VERSION = 5`; `target` on light and camera nodes; overridable), `src/core/schema/parse.ts` (migration 4 → 5), `src/core/schema/factory.ts`, `src/core/scene/edit.ts`, `src/ui/actions.ts`, `src/ui/CameraSection.tsx` ("Focus on target"), `src/ui/plan/PlanOverlay.tsx` (target dots), `src/ui/stage/stageRings.ts` ("Aim")
- Create: `src/core/scene/aim.ts`, `src/core/scene/aim.test.ts`, `src/ui/plan/SideView.tsx`, `src/ui/plan/SideView.test.tsx`
- Test: `e2e/aim.spec.ts`

**Interfaces:**
- Produces (schema): `target: Vec3 | null` on `LightNode` (all light types; ignored for lights of type `sun`, which covers the Sun and Moon presets and keeps their M1 sky placement) and `CameraNode`; `'target'` added to `OVERRIDABLE_KEYS`. Migration 4 → 5 sets `target: null` everywhere and changes nothing else (a v4 scene looks and behaves identically).
- Produces (`src/core/scene/aim.ts`, pure): `aimRotation(position: Vec3, target: Vec3): Quat` (−Z towards the target, no roll, +Y up; a target closer than 1 mm or within 0.5° of straight up/down returns the rotation with the previous yaw kept, passed as `fallbackYaw: number`, and pitch ±89.5°); `defaultTarget(at: Vec3, objects: { centre: Vec3 }[], facingYaw: number): Vec3` (the nearest object's centre with y = 1.6, else 3 m along `facingYaw` at y = 1.6); `tiltDegrees(position: Vec3, target: Vec3): number`; `focusDistanceToTarget(cameraTransform: Transform, target: Vec3): number` (along the optical axis, never below `minFocusM` for the lens).
- Produces (edits, `src/core/scene/edit.ts`): `setTarget(doc, shotId, id, target: Vec3 | null): void` (sets the target and, when not null, the rotation from `aimRotation`); `setTransform` keeps an aimed node aimed (recomputes rotation when position changes and a target is set) and a rotation change from the 3D gizmo on an aimed node clears its target (`commitTransform` path).
- Produces (UI): lights and cameras added from rings arrive with `defaultTarget`; the plan draws the target dot with a dashed line (aimed) or a 24 px direction tick (free); dragging the dot calls `setTarget` (one undo step per drag); the object ring's "Aim" on a free node sets the target 3 m ahead at its current height. `SideView` (SVG, bottom right of the editor rectangle, 36% wide, shown in Plan for a selected light or camera with a target): floor line, the object and the target at their heights along the line between them, heights in metres, "tilt N° down"; dragging either vertically sets its height (0 to 10 m, one undo step per drag). The camera drawer gets "Focus on target" (disabled without a target).

- [ ] **Step 1: Write the failing tests** — `aim.test.ts`: `aimRotation` applied to −Z points at the target to 1e-9 for 100 random pairs, has zero roll (the rotated +X has y = 0), and is finite for coincident and vertical targets; `defaultTarget` picks the nearest centre and the empty-floor fallback; `tiltDegrees((0,2.4,0),(2.9,1.6,0))` is 15.4° to 0.1; `focusDistanceToTarget` for a target off the axis uses the axial distance. `parse.test.ts`: a v4 scene migrates to v5 with `target: null` on every light and camera and is otherwise deep-equal. `edit.test.ts`: moving an aimed light keeps it pointed at its target; a gizmo rotation clears the target; setting a target and moving are one undo step each. `SideView.test.tsx`: heights and tilt text render from the node; a drag sets the height.
- [ ] **Step 2: Run and see them fail.**
- [ ] **Step 3: Implement** schema, migration, `aim.ts`, edits, the plan target handles, `SideView`, "Aim", "Focus on target".
- [ ] **Step 4: Run the unit tests and see them pass**, plus `src/core/schema` and `src/storage` suites (migration).
- [ ] **Step 5: E2E `e2e/aim.spec.ts`** on the three projects: add a Fresnel from the Light ring near a box: its target is the box's centre at 1.6 m, and the light's −Z points there (hook); drag its target dot in the plan: the light turns to follow; drag the light in the side view up 0.5 m: its height and the tilt text change, one undo step; a v4 scene saved by M2 opens unchanged (load a fixture scene; compare transforms).
- [ ] **Step 6: Commit** — `feat: aim lights and cameras at a target, with a side view (scene version 5)`

---

### Task 5: Walls

**Files:**
- Modify: `src/core/schema/types.ts` (wall node kind in version 5), `src/core/schema/parse.ts` (validation; still version 5: M3 is unreleased, so walls join the same version), `src/core/schema/factory.ts`, `src/core/scene/edit.ts`, `src/engine/SceneNodes.tsx`, `src/engine/obstacleBoxes.tsx`, `src/engine/effects` depth-of-field bound if it lists kinds, `src/ui/stage/stageRings.ts` ("Wall"), `src/ui/InspectorPanel.tsx` (wall section), `src/ui/plan/PlanOverlay.tsx`
- Create: `src/core/scene/walls.ts`, `src/core/scene/walls.test.ts`, `src/engine/WallMesh.tsx`, `src/engine/WallMesh.test.tsx`, `src/ui/plan/WallTool.tsx`, `src/ui/plan/WallTool.test.tsx`
- Test: `e2e/walls.spec.ts`

**Interfaces:**
- Produces (schema): `WallNode = { kind: 'wall'; id; name; parentId: null; visible: boolean; start: { x: number; z: number }; end: { x: number; z: number }; height: number (0.1 to 10, default 2.5); thickness: number (0.02 to 1, default 0.1); color: string (default '#b3b3b3', matte 70% grey) }`. Walls have no transform rotation or scale in the document: their geometry is `start`, `end`, `height`, `thickness`; their 3D transform is derived. Walls are not overridable per shot.
- Produces (`src/core/scene/walls.ts`, pure): `JOIN_EPSILON_M = 0.001`; `wallTransform(w: WallNode): Transform` (centre at mid-point, y = height / 2, yaw along start→end, scale = length × height × thickness for a unit box); `snapWallPoint(p: {x,z}, prev: {x,z} | null, ends: {x,z}[], angleStepDeg = 15, endRadiusM = 0.15): {x,z}` (end snapping wins over angle snapping); `jointsAt(doc, p: {x,z}): { wallId: string; end: 'start' | 'end' }[]` (all wall ends within `JOIN_EPSILON_M`); `moveCorner(doc, shotId, p: {x,z}, to: {x,z}): void` (moves every end at `p`, one edit); `moveWall(doc, id, dx, dz): void` (moves both ends: it detaches from neighbours by construction).
- Produces (UI): "Wall" in the Set ring enters wall mode in Plan (a banner "Drawing walls · double-tap to finish" with a Done button): press-drag-lift draws one wall; a tap after a wall continues the chain from its end; a double-tap or Done ends the mode; a tap without a previous point and without a drag creates nothing. Corner handles on the selected wall's ends call `moveCorner`; dragging a wall's middle calls `moveWall`. In 3D the move gizmo moves a wall along the floor (translate only; rotate and scale are not offered, and "Scale" is absent from its ring). The drawer shows length (read-only), height, thickness and colour.
- `WallMesh`: a box from `wallTransform`, `meshPhysicalMaterial` matte like props, casts and receives shadows, registered for picking, metering and the depth-of-field nearest-content bound like a prop.

- [ ] **Step 1: Write the failing tests** — `walls.test.ts`: `wallTransform` of a wall (0,0)→(4,0), h 2.5, t 0.1 gives centre (2, 1.25, 0) and size 4 × 2.5 × 0.1; `snapWallPoint` snaps a point 0.1 m from an existing end onto it, otherwise to the nearest 15° from `prev`; `moveCorner` moves both walls of a chain in one undo step; `moveWall` leaves its former neighbour where it was; a zero-length wall is rejected by the factory (returns null). `parse.test.ts`: a wall with `height: 0` or a missing `end` is invalid. `WallTool.test.tsx`: drag draws one wall; tap continues; double-tap ends; a bare tap creates nothing; a chain that crosses itself is kept. `WallMesh.test.tsx`: casts and receives shadows; its box matches `wallTransform`.
- [ ] **Step 2: Run and see them fail.**
- [ ] **Step 3: Implement** the schema, `walls.ts`, `WallMesh`, the wall tool, corner and middle drags, the 3D translate-only rule and the drawer section.
- [ ] **Step 4: Run the unit tests and see them pass.**
- [ ] **Step 5: E2E `e2e/walls.spec.ts`** on the three projects: draw an L of two walls in the plan; both appear in 3D standing on the floor; a light outside the L does not light the floor inside its corner (the floor pixel behind a wall reads darker than the same pixel with the wall hidden, in Lit view); drag the shared corner: both walls follow, one undo step; save and reload keeps them.
- [ ] **Step 6: Commit** — `feat: draw simple walls in the plan`

---

### Task 6: The Camera stage layout

**Files:**
- Modify: `src/core/view/viewRects.ts` and its test (an `inset` layout), `src/store/editorStore.ts` (`insetSwapped: boolean`, `toggleInsetSwapped()`), `src/engine/views/ViewLayout.tsx`, `src/engine/views/pointer.ts` (input goes to the editor rectangle wherever it is), `src/ui/stage/StageShell.tsx` (the inset frame with a "Swap views" button), `src/ui/FrameGuides.tsx` and `src/ui/CameraViewOverlay.tsx` (follow the camera rectangle when it is the inset), `src/ui/stage/stageRings.ts` (Camera stage view items)
- Test: `e2e/cameraStage.spec.ts`

**Interfaces:**
- Produces (`src/core/view/viewRects.ts`): `ViewLayout` gains `'inset'`; `layoutRects('inset', w, h, swapped = false)`: the large view fills the area; the small one sits bottom left, 16 px from both edges, 30% of the area's width and the large view's aspect; `swapped` exchanges which is large (camera large by default). `arrangement: 'inset'`.
- Produces (behaviour): entering the Camera stage sets layout `inset` unless the user chose another layout in that stage this session; the camera view stays display only wherever it is (input in its rectangle ignored, as in M2); the editor view is fully editable in the inset; "Swap views" (44 px button on the inset's top right corner) toggles `insetSwapped`; frame guides, the false-colour legend and the camera status follow the camera rectangle. The existing Editor / Camera / Split items in the Camera ring still work.

- [ ] **Step 1: Write the failing tests** — `viewRects.test.ts`: inset rectangles for 1180×700 (camera full, editor 354 px wide at bottom left 16 px in), swapped, and in device pixels without gaps; `pointer.test.ts`: a pointer in the inset when the editor is the inset reaches the editor; in the inset when the camera is the inset it is ignored.
- [ ] **Step 2: Run and see them fail.**
- [ ] **Step 3: Implement** the layout, the store flag, the view layout rendering both views (the inset drawn last), input mapping and the shell's inset frame.
- [ ] **Step 4: Run the unit tests and see them pass.**
- [ ] **Step 5: E2E `e2e/cameraStage.spec.ts`** on the three projects: in the Camera stage the camera view fills the area and the editor is in the inset; dragging a box in the inset moves it, and the camera view shows the change; a tap in the camera view selects nothing; Swap views exchanges them and the guides move with the camera view (the guides-against-pixels check from `monitoring.spec.ts` in both states); idle renders zero frames; the brightness-equality and FOV checks still pass in `inset`.
- [ ] **Step 6: Commit** — `feat: the Camera stage shows the camera view large with the editor inset`

---

### Task 7: Switch over, acceptance and documents

**Files:**
- Modify: `src/ui/AppShell.tsx` (the stage shell only), `src/ui/stage/layoutSetting.ts` (removed, with its toggle), `e2e/helpers.ts` (the helpers drive the new screen: `press(page, 'Add')` taps the Add button; stage-dependent items switch stage first through a `inStage(page, stage)` helper), every e2e spec that addressed the toolbar or side panels (port them through the helpers; their assertions stay the same), `docs/superpowers/specs/2026-11-11-scene-builder-design.md` (section 13: M3 is this layout, M4 shots and export, M5 actors; a section 21 recording M3's decisions), `docs/known-limitations.md`
- Delete: `src/ui/Toolbar.tsx`, `src/ui/ViewLayoutControls.tsx`, `src/ui/ViewControls.tsx`, the classic shell's panel layout, and their tests (after their behaviour is covered by the stage screen's tests)
- Create: `e2e/m3-acceptance.spec.ts`, `docs/manual-checks/m3-tablet.md`

**Interfaces:**
- Consumes: everything above.

- [ ] **Step 1: Port the helpers and specs** so the whole suite runs against the stage screen with the same assertions; any assertion that cannot hold in the new layout is listed in the report with the reason, not deleted silently.
- [ ] **Step 2: Remove the classic layout** and the setting; `npm run typecheck && npm run lint && npm test`.
- [ ] **Step 3: Acceptance journey `e2e/m3-acceptance.spec.ts`** on the three projects, the spec's success scene: in Plan draw a room of three walls; add two boxes (table, chair) and a cylinder (actor) by holds and drag them into place; add three lights from the Light ring (they arrive aimed at the cylinder) and adjust one's height in the side view; add a camera, aim its target at the cylinder, "Focus on target"; switch to the Camera stage: the cylinder is in frame and in focus (blur circle under the circle of confusion), the walls and boxes are where the plan put them (projected points within 1 px); reload: everything restored; no console errors.
- [ ] **Step 4: `docs/manual-checks/m3-tablet.md`**: the owner's iPad checklist in the style of `m2-tablet.md`: holds and rings in each stage, the drawer and its tuck gesture, plan dragging, pinch and pan, the wall tool, target dots and the side view, the Camera stage inset and Swap views, portrait and landscape, and a results section.
- [ ] **Step 5: Documents**: product spec section 13 and a new section 21 (M3 decisions and corrections), known limitations updated.
- [ ] **Step 6: Commit** — `feat: the stage layout becomes the only layout; M3 acceptance and tablet checklist`
