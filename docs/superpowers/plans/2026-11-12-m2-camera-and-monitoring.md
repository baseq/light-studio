# M2 Camera and Monitoring Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The user places film cameras with a real sensor and lens, looks through them beside the editor view, sees framing guides, physically derived depth of field and false colour, and sets exposure with ISO, shutter, aperture and ND.

**Architecture:** A camera is a new node kind in scene version 4. All optics and exposure maths is pure code in `src/core/optics/`. There is still one WebGL canvas and one scene graph: the editor view renders straight to its part of the canvas, and the camera view renders the same scene through the active camera into an offscreen linear target, runs the effect stack (depth of field, tone mapping, false colour) and is drawn into its own rectangle. Editor interaction (tap, gizmo, orbit) stays in the editor view, so the single-viewport engine state from M1 remains valid.

**Tech Stack:** As M1. Effects are custom passes on three.js render targets (no new rendering dependency), so they cannot drift from the installed three.js version.

**Spec:** `docs/superpowers/specs/2026-11-11-scene-builder-design.md` (sections 5, 9, 10, 13 and 18). The M1 ledger with deferred items is at `docs/superpowers/notes/2026-11-12-m1-ledger.md`. M0 and M1 Global Constraints still bind.

## Global Constraints

- Every M0 and M1 Global Constraint still applies: metres and radians in the document; layer import rules enforced by ESLint with no eslint-disable; quaternion rotations; one gesture is one undo step; editor state is not saved; WebGL2 only; no network after first load; touch-first with 44 by 44 CSS px targets; exact dependency pins; formulas only in `src/core/`; schema changes only through migrations; edit functions run on Immer drafts; on-demand rendering; the commit trailer `Co-Authored-By: Claude <noreply@anthropic.com>`.
- Scene version is 4 (version 3 came from the sun-placement fix after M1). Scenes of versions 1 to 3 must open and look the same.
- Optics and exposure formulas live in `src/core/optics/`, pure and unit-tested with pinned numbers. Shader code that repeats a formula must be proven equal to the core function by a pixel test.
- Units in the UI: focal length and sensor size in millimetres; focus distance in metres; aperture as an f-number; shutter as an angle in degrees at a frame rate, shown also as a speed; ISO; ND in stops.
- One canvas, one scene graph. No second WebGL context. Nothing renders while idle in any view layout.
- The camera view never shows editor-only objects (helpers, gizmo, grid, placeholders).
- Accuracy tests use the linear-luminance hooks and fail hard on the desktop project when float render targets are missing.
- E2E conventions from M1 (`e2e/helpers.ts`): `/?e2e` hook, tap or click helpers, exact-name locators, no fixed sleeps, storage cleared in set-up, no silent retries, 60 s test timeout.

## Decisions made in this plan (all the planner's calls; recorded in the spec by Task 1)

1. **Split view is one canvas with two rectangles**, not two canvases. The editor view keeps all interaction; the camera view is a display. Layouts: Editor, Camera, Split (side by side on wide screens, stacked on narrow ones).
2. **Exposure convention matches a handheld meter.** A camera's exposure value at ISO 100 is `EV100 = log2(N^2 / t) - log2(ISO / 100) + ND`. The image is scaled by `1 / (0.694 * 2^EV100)`, the constant chosen so that a scene whose average luminance a reflected-light meter with K = 12.5 reads as that EV is rendered at 18%. Stored M1 exposure values are raised by `log2(1.2 / 0.694)` (about 0.79) in the migration so every scene looks the same.
3. **Two exposures.** Each camera has its own exposure from ISO, shutter, aperture and ND, used in the camera view. The scene keeps one viewer exposure for the editor view. A camera's Auto sets its ISO; "Copy to viewer" copies the camera's EV to the editor view.
4. **Depth of field is computed from the thin-lens formula**, not an artistic blur: the blur circle on the sensor for an object at distance d with focus at s is `f^2 * |d - s| / (N * d * (s - f))`.
5. **False colour is read from the displayed signal** (after tone mapping, as a percentage of full scale) with these bands: 0 to 2.5 purple, 2.5 to 4 blue, 38 to 42 green, 52 to 56 pink, 97 to 99 yellow, 99 to 100 red; everything else is shown as grey at its own brightness. These follow a widely used camera false-colour scheme and are the planner's choice of numbers; they sit in one core table.
6. **The camera aims freely** (including up at the sky). The editor camera's orbit limits are unchanged. "Set from view" copies the editor view onto the selected camera, and "Look through" switches the layout to the camera.
7. **Quality tiers** (High, Medium, Low) cap the pixel ratio, shadow map size and depth-of-field sample count. The tier is picked from a short timing test at first start, stored on the device, and can be changed by the user.
8. **Barn doors, shot lists, stills export and the starter kit are not in M2.**

## Review Focus

1. A scene with no camera, and deleting the active camera while looking through it: the camera view shows "No camera" and offers to add one; nothing crashes; the layout stays usable. Test in Task 4.
2. Extreme lens values (focal length at both ends, f/0.95 and f/32, focus distance closer than the focal length allows, focus at 1000 m): no NaN, no black frame, limits enforced with the previous value kept. Test in Tasks 2 and 3.
3. Resizing, rotating a tablet, and switching layouts while a frame is pending: both views stay correctly sized and sharp, with no stretched image and no stale frame. Test in Task 4.
4. WebGL context loss with the camera view and effects active: both views come back. Test in Task 6.
5. A scene saved in M1 (version 3) opened in M2: looks the same in the editor view (exposure migrated), has no camera, and saves as version 4 without losing anything. Test in Task 1.

---

## File Structure

```
src/core/optics/sensors.ts         sensor presets
src/core/optics/lens.ts            field of view, hyperfocal, focus limits, blur circle
src/core/optics/exposure.ts        camera EV, exposure scale, shutter conversions (replaces core/light/exposure.ts)
src/core/optics/frame.ts           delivery frame inside the sensor gate, safe areas
src/core/optics/falseColour.ts     band table and lookup
src/core/schema/*                  CameraNode, activeCameraId, version 4 migration
src/core/scene/edit.ts             camera edits
src/engine/views/ViewLayout.tsx    the two rectangles and the render loop that draws them
src/engine/views/cameraView.ts     offscreen target, effect chain, blit
src/engine/effects/dof.ts          blur-circle pass and gather blur
src/engine/effects/display.ts      tone mapping and false colour pass
src/engine/CameraObject.tsx        camera node: helper frustum, pickable body
src/engine/quality.ts              tier settings and the start-up timing test
src/ui/CameraSection.tsx           inspector section for cameras
src/ui/ViewLayoutControls.tsx      Editor / Camera / Split, false colour, guides
src/ui/FrameGuides.tsx             overlay drawn over the camera view
src/ui/QualityControl.tsx
e2e/camera.spec.ts, e2e/dof.spec.ts, e2e/monitoring.spec.ts, e2e/m2-acceptance.spec.ts
```

---

### Task 1: Carried-over fixes, then scene version 4 with cameras

**Files:** `src/storage/index.ts`, `src/app/sceneSession.ts` and tests; `public/licenses/*`, `ASSETS.md`; `e2e/fixtures/*`, `scripts/make-fixtures.mjs`, `e2e/models.spec.ts`; `src/core/schema/types.ts`, `parse.ts`, `factory.ts`; `src/core/scene/edit.ts`; `src/core/optics/sensors.ts`; the spec.

**Part A, carried over from M1 (one commit each):**
- **Storage move that cannot finish.** When copying scenes from IndexedDB to OPFS fails, open IndexedDB instead (every scene is there; the remembered backend stays IndexedDB; the copy is tried again at the next start) and show the banner "Your scenes are still in this browser's older storage. Moving them will be tried again next time." Keep the start-up failure with Retry only when neither store can be opened. Tests: an unreadable IndexedDB blob, a full disk, and IndexedDB failing to open while OPFS works; in each the user can open their scenes or is told truthfully why not.
- **Licence texts.** Ship the UI font's licence text and the Draco and Basis decoders' licence texts (and NOTICE files where upstream has them) under `public/licenses/`, linked from `ASSETS.md`. Texts must come from the packages or their upstream repositories; a text that cannot be obtained is reported, not written from memory.
- **Meshopt and KTX2 fixtures.** Generated fixtures and an offline e2e test for each, like the Draco one. If a fixture cannot be generated offline, say so and cover the decoder path with a unit-level check.

**Part B, schema:**

```ts
export const SCENE_VERSION = 4;
export type SensorPreset = 'full-frame' | 'super-35' | 'micro-four-thirds' | 'custom';
export type FrameGuide = 'gate' | '16:9' | '1.85:1' | '2.39:1' | '4:3';
export type CameraNode = NodeBase & { kind: 'camera';
  sensorPreset: SensorPreset; sensorWidth: number; sensorHeight: number;   // mm, 4..70
  focalLength: number;        // mm, 8..400
  fNumber: number;            // 0.95..32
  focusDistance: number;      // m, 0.1..1000
  iso: number;                // 50..25600
  shutterAngle: number;       // degrees, 1..360
  frameRate: number;          // 1..120
  ndStops: number;            // 0..10
  frameGuide: FrameGuide };
export type SceneDocument = { ...; activeCameraId: string | null };
export const CAMERA_OVERRIDABLE_KEYS = ['focalLength', 'fNumber', 'focusDistance', 'iso', 'shutterAngle', 'ndStops', 'frameGuide'] as const;   // added to OVERRIDABLE_KEYS

// factory.ts
export function createCamera(name: string): CameraNode;
// defaults: full-frame 36 x 24, 35 mm, f/2.8, focus 3 m, ISO 800, shutter 180 at 24 fps, ND 0, guide '16:9', position (0, 1.6, 4), looking along -Z
```

- Sensor presets (mm): full frame 36 x 24; Super 35 24.89 x 18.66; Micro Four Thirds 17.3 x 13. Choosing a preset sets width and height; editing either switches the preset to `custom`.
- Integrity: `activeCameraId` is null or the id of a camera node; a camera-only key may be overridden only on a camera. Removing the active camera sets `activeCameraId` to the first remaining camera or null.
- Migration 3 to 4: add `activeCameraId: null`; add `log2(1.2 / 0.694)` to `environment.exposureEv`, clamped to the field's range. Existing tests that pin exposure numbers move by the same amount, and the accuracy tests must still pass unchanged in what they measure.
- Cameras render nothing yet; the hierarchy lists them and the inspector shows the common fields.

- [ ] **Step 1: Part A, each item test-first.**
- [ ] **Step 2: Write the failing schema tests:** round trip with a camera and `activeCameraId`; each out-of-range field rejected; a camera key overridden on a light rejected; migration of a version 3 scene (exposure raised by 0.7900 to 4 decimals, `activeCameraId` null, everything else equal) and of a version 1 scene through all steps; removing the active camera.
- [ ] **Step 3: Implement.** Record the plan's eight decisions in the spec as section 19.
- [ ] **Step 4: Run** `npm run typecheck && npm run lint && npm test && npm run e2e`; expected: PASS.
- [ ] **Step 5: Commit** with message `feat(core): scene version 4 with cameras; carried-over storage, licence and fixture fixes`.

---

### Task 2: Optics and exposure maths

**Files:** `src/core/optics/lens.ts`, `exposure.ts`, `frame.ts`, `falseColour.ts`, tests beside each; remove `src/core/light/exposure.ts` and move its callers.

```ts
// lens.ts (millimetres unless stated)
export function horizontalFovDeg(sensorWidth: number, focalLength: number): number;      // 2 * atan(w / 2f)
export function verticalFovDeg(sensorHeight: number, focalLength: number): number;
export function circleOfConfusion(sensorWidth: number, sensorHeight: number): number;      // diagonal / 1500
export function hyperfocalM(focalLength: number, fNumber: number, coc: number): number;    // (f^2 / (N c) + f) / 1000
export function focusLimitsM(focalLength: number, fNumber: number, coc: number, focusM: number): { nearM: number; farM: number };   // farM = Infinity at or beyond hyperfocal
export function blurCircleMm(focalLength: number, fNumber: number, focusM: number, objectM: number): number;   // f^2 |d - s| / (N d (s - f)), distances in mm inside
export function minFocusM(focalLength: number): number;                                     // the closest focus the formula allows with margin: 1.2 f

// exposure.ts
export const EXPOSURE_CONSTANT = 0.694;
export function shutterSeconds(shutterAngle: number, frameRate: number): number;            // angle / (360 * fps)
export function cameraEv100(fNumber: number, shutterS: number, iso: number, ndStops: number): number;   // log2(N^2 / t) - log2(ISO / 100) + ND
export function exposureScale(ev100: number): number;                                        // 1 / (EXPOSURE_CONSTANT * 2^ev)
export function evForAverageLuminance(nits: number): number;                                 // log2(nits / (0.18 * EXPOSURE_CONSTANT)), clamped
export function isoForEv(ev100: number, fNumber: number, shutterS: number, ndStops: number): number;   // inverse of cameraEv100 in ISO, clamped to 50..25600

// frame.ts
export function deliveryFrame(sensorWidth: number, sensorHeight: number, guide: FrameGuide): { x: number; y: number; width: number; height: number };   // fractions of the gate, centred
export const ACTION_SAFE = 0.93;  export const TITLE_SAFE = 0.9;

// falseColour.ts
export type FalseColourBand = { from: number; to: number; rgb: [number, number, number]; name: string };
export const FALSE_COLOUR_BANDS: readonly FalseColourBand[];     // percentages of full scale, as in decision 5
export function falseColourOf(signalPercent: number): [number, number, number] | null;     // null means "show as grey"
```

- [ ] **Step 1: Write the failing tests** with pinned numbers:
  - `horizontalFovDeg(36, 50)` is 39.598 to 3 decimals (the spec's acceptance value 39.6); `verticalFovDeg(24, 50)` is 26.991; Super 35 and Micro Four Thirds at 35 mm.
  - `circleOfConfusion(36, 24)` is 0.02884 to 5 decimals.
  - `hyperfocalM(50, 2.8, circleOfConfusion(36, 24))` is 31.00 to 2 decimals; `focusLimitsM` with the same lens focused at 3 m is near 2.74, far 3.32 to 2 decimals (near = s (H - f) / (H + s - 2 f), far = s (H - f) / (H - s), with H the hyperfocal distance including f); focus at the hyperfocal distance gives far Infinity and near half of it.
  - `blurCircleMm(50, 2.8, 3, 3)` is 0; `blurCircleMm(50, 2.8, 3, 6)` is 0.1513 to 4 decimals; symmetric cases in front of focus; finite for every value in the schema ranges with focus clamped to `minFocusM`.
  - `shutterSeconds(180, 24)` is 1/48; `cameraEv100(2.8, 1/48, 800, 0)` is 5.556 to 3 decimals; one stop of ND adds 1; doubling ISO subtracts 1; `isoForEv` inverts `cameraEv100`.
  - `exposureScale`: a luminance `L = 0.125 * 2^ev` (what a K = 12.5 meter reads as that EV) times `exposureScale(ev)` is 0.18 to 3 decimals, for ev 0, 8 and 15.
  - `deliveryFrame(36, 24, '16:9')` is full width, height 0.84375; `'2.39:1'` full width, height 0.6276; `'4:3'` full height, width 0.8889; `'gate'` is the whole gate.
  - `falseColourOf` at the centre and both edges of every band, and null between bands.
- [ ] **Step 2: Run**; expected: FAIL.
- [ ] **Step 3: Implement**; move every caller of the old exposure module.
- [ ] **Step 4: Run** `npm run typecheck && npm run lint && npm test && npm run e2e`; expected: PASS.
- [ ] **Step 5: Commit** with message `feat(core): lens, exposure, framing and false-colour maths`.

---

### Task 3: Camera nodes in the editor and their inspector

**Files:** `src/engine/CameraObject.tsx`, `src/ui/CameraSection.tsx`, `src/ui/actions.ts`, `Toolbar.tsx`, `InspectorPanel.tsx`, `src/core/scene/edit.ts` (`setActiveCamera`), tests, `e2e/camera.spec.ts`.

- A camera node has a pickable body and a wire frustum showing its field of view out to the focus distance, with the focus plane drawn; editor-only; selectable, movable and rotatable like a light; scale unavailable.
- Add menu: "Camera". The first camera added becomes the active camera, in the same undo step.
- Inspector for a camera: Name; Position; Rotation; Sensor (preset select; width and height fields); Focal length (slider 8 to 400 mm, log scale, with preset buttons 18, 24, 35, 50, 85, 135); Aperture (the standard third-stop f-numbers from 0.95 to 32, as a stepper and a field); Focus distance (log slider 0.1 to 1000 m, never below `minFocusM`); read-only "Field of view" (horizontal and vertical degrees), "Hyperfocal" and "In focus from … to …" (metres, "to infinity" when it applies); Exposure: ISO (standard third-stop values 50 to 25600), Shutter (angle with presets 45, 90, 172.8, 180, 360 and the speed shown beside it), Frame rate, ND (0 to 10 stops in thirds), read-only "EV at ISO 100"; Frame guide select; buttons "Make active", "Set from view", "Look through", Duplicate, Delete.
- "Set from view" writes the editor camera's world position and orientation to the camera node as one undo step (the editor camera pose accessor gains orientation). "Look through" makes the camera active and switches the layout (Task 4; until then it only makes it active).
- Every field commits through `updateNode` with the active shot, one undo step each; out-of-range input is rejected with the previous value kept.

Tests: the inspector's read-outs equal the core functions for the pinned cases of Task 2; presets; rejection of out-of-range values; focus distance cannot go below the lens's minimum; "Set from view" then the camera's pose equals the editor's; the first camera becomes active and undo removes both; the frustum's corner at the focus distance lies where `horizontalFovDeg` says (engine unit test); e2e: add a camera, change the focal length with the slider (one undo step), reload, values kept.

- [ ] Steps 1 to 5 as in earlier tasks. Commit: `feat: camera nodes with a lens and exposure inspector`.

---

### Task 4: Two views on one canvas

**Files:** `src/engine/views/ViewLayout.tsx`, `cameraView.ts`, `src/engine/Viewport.tsx`, `FrameRequester.tsx`, `metering.ts`, `E2EHook.tsx`, `src/store/editorStore.ts`, `src/ui/ViewLayoutControls.tsx`, `AppShell.tsx`, tests, `e2e/camera.spec.ts`.

- Editor state: `viewLayout: 'editor' | 'camera' | 'split'` (default `editor`; not saved).
- The viewport area is divided into one or two rectangles (split: side by side at 1024 px and wider, stacked below). R3F's automatic render is replaced by one render function that, each requested frame, draws the editor view into its rectangle with viewport and scissor, and the camera view into its rectangle by rendering the scene through the active camera into an offscreen linear target sized to the rectangle's sensor-gate fit at the current pixel ratio, then drawing that target to the canvas. In this task the offscreen image is only tone-mapped and exposed (the display pass of Task 6 replaces this); depth of field comes in Task 5.
- The camera view shows the full sensor gate, letterboxed inside its rectangle, with the camera's exposure (`exposureScale(cameraEv100(...))`), in Lit view always; it hides editor-only objects. With no active camera it shows "No camera" and an "Add camera" button.
- Pointer input: taps, the gizmo and orbit act only inside the editor rectangle; the camera rectangle ignores them. Pointer coordinates, `screenPointOf` and picking use the editor rectangle. In `camera` layout there is no editor rectangle: selection is by the hierarchy and edits by the inspector.
- Shadows, the asset cache, metering and the frame-request logic stay single: shadow maps are drawn once per frame and used by both views; a metering read says which view it is for (`'editor' | 'camera'`).
- Layout, resize and device rotation request a frame; both rectangles are re-measured; an idle scene still renders nothing in every layout.
- `ViewLayoutControls` in the toolbar: Editor, Camera, Split.

Tests: unit tests for the rectangle maths (gate fit, split and stacked) as pure functions; engine tests that the editor camera's and the active camera's projection match their rectangles' aspect; e2e: the three layouts on all projects (a coloured box appears in both views in split, at the positions the two cameras imply); the camera view's horizontal field of view measured on screen (two markers at known world positions land at the predicted fractions of the gate width within 1%, for 50 mm full frame and 18 mm Super 35); taps in the camera rectangle select nothing and do not orbit; deleting the active camera while looking through it shows "No camera"; resize and rotate keep both views sharp (canvas buffer size matches the rectangles); idle renders no frames in each layout; the existing frames, lights, environment and acceptance specs pass unchanged in the editor layout.

- [ ] Steps 1 to 5. Commit: `feat(engine): editor and camera views on one canvas`.

---

### Task 5: Depth of field

**Files:** `src/engine/effects/dof.ts`, `cameraView.ts`, `src/engine/quality.ts` (sample counts), `E2EHook.tsx`, tests, `e2e/dof.spec.ts`.

- The camera view's offscreen render keeps a depth texture. A blur-circle pass computes, per pixel, the blur circle diameter in pixels from linear depth with the thin-lens formula (the same expression as `blurCircleMm`, scaled by image width over sensor width), signed for in front of and behind focus, and clamped to a maximum (2% of the image width, at least 8 px).
- A gather blur then averages a disc of samples whose radius is the pixel's blur circle, weighting samples so that sharp foreground does not bleed into blurred background and blurred foreground spreads over what is behind it (two layers: behind focus and in front of focus, composited). Sample counts come from the quality tier (High 64, Medium 32, Low 16), with the pass at half resolution on Medium and Low.
- Depth of field can be switched off per camera view (a "Depth of field" toggle in the view controls; editor state) and is off automatically when the largest blur circle in the frame is under one pixel.
- `window.__lightStudioE2E` gains `blurCircleAt(point)` (the blur-circle pass's value at a camera-view point, in pixels) for tests.

Tests:
- Shader equals core: for a plane at 6 m with focus at 3 m, 50 mm at f/2.8 on full frame, `blurCircleAt` equals `blurCircleMm(50, 2.8, 3, 6) / 36 * imageWidth` within 2%; also in front of focus, and at the focus distance (0 within half a pixel).
- Measured blur: a small bright square on a dark ground at a known distance behind focus renders as a disc whose measured diameter (width at half maximum from the luminance hook across it) equals the predicted blur circle within 10%, at two apertures; stopping down from f/2 to f/8 shrinks it by 4 within 10%.
- Sharp stays sharp: an edge at the focus distance has the same width with depth of field on and off (within half a pixel).
- No halo: a sharp bright object in focus in front of a blurred dark background does not brighten the background beyond one pixel from its edge.
- Extremes: f/0.95 at 400 mm and focus at 1000 m render without NaN or a black frame.
- Idle scene renders no frames with depth of field on; memory spec: toggling it 20 times does not grow `renderer.info.memory`.

- [ ] Steps 1 to 5. Commit: `feat(engine): thin-lens depth of field in the camera view`.

---

### Task 6: Display pass: tone mapping, false colour and frame guides

**Files:** `src/engine/effects/display.ts`, `cameraView.ts`, `src/ui/FrameGuides.tsx`, `ViewLayoutControls.tsx`, `src/store/editorStore.ts`, tests, `e2e/monitoring.spec.ts`.

- The camera view's last pass applies the camera's exposure and ACES Filmic tone mapping (the same curve the editor view gets from the renderer; proven by a pixel test that the two views show the same colour for the same surface under the same exposure), then, when "False colour" is on (editor state, camera view only), replaces each pixel by its band colour from `FALSE_COLOUR_BANDS`, or by grey at its own brightness between bands. The signal is the luma of the display-encoded pixel as a percentage of full scale. The band table is passed to the shader from the core table, not repeated in it.
- A legend for false colour (band names and percentages from the core table) is shown beside the camera view while it is on.
- Frame guides are a DOM overlay over the camera view's gate rectangle: the delivery frame from `deliveryFrame` (the area outside it dimmed), action-safe and title-safe rectangles inside it, a centre cross, each with a toggle; the guide choice comes from the camera node.
- Context loss: both views and all effect targets are rebuilt on restore.

Tests: the two views agree on a mid-grey surface within 2 of 255; a grey ramp across the camera view maps to the band colours at the percentages in the table (each band's centre pixel shows its colour; pixels between bands are grey); an 18% surface correctly exposed for the camera (Auto) reads green; a clipped highlight reads red and deep shadow purple; the legend lists the table; the guide rectangles' DOM boxes match `deliveryFrame` for each guide within 1 px on all projects, and follow layout changes; context loss and restore with false colour and depth of field on.

- [ ] Steps 1 to 5. Commit: `feat: display pass with false colour, and frame guides`.

---

### Task 7: Camera exposure controls and Auto

**Files:** `src/ui/CameraSection.tsx`, `EnvironmentPanel.tsx`, `src/engine/Exposure.tsx`, `metering.ts`, tests, `e2e/camera.spec.ts`.

- The camera section's "Auto" meters the camera view once (covered pixels, as in M1) and sets the camera's ISO to `isoForEv(evForAverageLuminance(average), fNumber, shutter, nd)`; if the needed ISO is outside 50 to 25600 it is clamped and a note says by how many stops the image is still off and which control to change.
- "Copy to viewer" sets the scene's viewer exposure to the camera's EV (one undo step). The Environment panel's exposure control is relabelled "Viewer exposure" and its Auto meters the editor view.
- Opening the aperture brightens the camera view as well as narrowing depth of field; shutter and ND change brightness only.

Tests: one stop of each control changes a mid-grey surface's linear output by a factor of 2 within 2% (aperture f/2.8 to f/4, shutter 180 to 90 degrees, ISO 800 to 400, ND 0 to 1); Auto brings the camera view's average to 18% within 0.1 stop and changes only ISO; clamping note; "Copy to viewer" makes the two views match; the viewer exposure and the camera exposure are independent otherwise; a scene migrated from version 3 looks the same in the editor view (pixel comparison against a stored reference rendered before migration is not possible, so assert the migrated viewer exposure times the surface luminance equals the pre-migration product from the M1 formula).

- [ ] Steps 1 to 5. Commit: `feat: camera exposure with ISO, shutter, aperture, ND and Auto`.

---

### Task 8: Quality tiers

**Files:** `src/engine/quality.ts`, `src/ui/QualityControl.tsx`, `src/engine/Viewport.tsx`, `LightObject.tsx` (shadow size cap), `effects/dof.ts`, tests.

- Tiers: High (pixel ratio up to 2, shadow maps as chosen, 64 depth-of-field samples at full resolution), Medium (pixel ratio up to 1.5, shadow maps capped at 2048, 32 samples at half resolution), Low (pixel ratio 1, shadow maps capped at 1024, 16 samples at half resolution, ambient effects off).
- At first start a timing test renders a fixed small scene offscreen for a bounded number of frames and picks the tier from the median frame time (thresholds in one table, chosen by the builder and documented); the result is stored in `localStorage` and never re-run unless the user presses "Re-test". A "Quality" control in the view controls shows the tier and lets the user override it.
- Changing the tier requests a frame, reallocates what depends on it (shadow maps, effect targets) and leaks nothing.

Tests: the tier table drives pixel ratio, shadow caps and sample counts (unit); the timing test's decision function with injected timings (unit); override persists across reload (e2e); switching tiers 10 times does not grow GPU memory (memory spec); the accuracy tests pass on Low as well as High (run the calibration checks of `e2e/lights.spec.ts` once with the tier forced to Low).

- [ ] Steps 1 to 5. Commit: `feat: quality tiers with a start-up timing test`.

---

### Task 9: Milestone acceptance

**Files:** `e2e/m2-acceptance.spec.ts`, `docs/manual-checks/m2-tablet.md`, `docs/known-limitations.md`, the spec.

- Journey (all three device projects, within the 60 s limit or split): import `cube.glb`; add a Fresnel spot aimed at it; add a camera; "Set from view"; switch to Split; set 50 mm, f/2, focus on the cube (focus distance set from the camera-to-cube distance shown in the inspector); assert the cube is sharp and a second cube 4 m behind it is blurred by the predicted amount within 15%; press the camera's Auto; turn on False colour and assert the lit face of an 18% grey ball beside the cube reads green; choose the 2.39:1 guide and assert its rectangle; reload; assert the camera, its lens and exposure values, the active camera and the layout-independent state are all restored and the frame is not blank; no console errors.
- `docs/manual-checks/m2-tablet.md`: the real-device checklist, including a frame-rate impression in Split with depth of field on at each quality tier, pinch and drag in the editor view with the camera view visible, device rotation in Split, and the start-up timing test's chosen tier on each tablet.
- Known limitations and the spec are updated for anything this milestone accepted.

- [ ] Steps 1 to 5. Commit: `feat: M2 acceptance journey and tablet checklist`.
