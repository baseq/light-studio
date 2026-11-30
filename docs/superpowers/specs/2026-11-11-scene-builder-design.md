# Cinematic Scene Builder: Design

Date: 2026-11-11
Status: approved by project owner 2026-11-11
Source: `Scene Builder Architecture & Implementation Plan.md` (the "original plan"), amended by the decisions below.

Items marked **[decided]** were stated by the project owner. Items marked **[call]** are the designer's choices and are open to objection.

---

## 1. Intent

A real-time 3D pre-visualization tool for filmmakers, directors and cinematographers. The user lays out a set, places lights that behave like physical film lights, blocks actors, looks through a camera with a real sensor and lens, and exports still frames and a storyboard.

The reason it exists is trust: what the user sees must correspond to what a real lens, real lights and real human bodies would produce. A tool that looks plausible but is numerically or anatomically wrong is worse than no tool.

## 2. Goals

1. **Accurate humans [decided].** Actors have correct proportions and metric scale, hold realistic poses, and cannot be moved into impossible or self-intersecting positions. This is the highest-priority quality bar. A previous pose-builder project failed here: poses were unrealistic and limbs clipped through the body when moved.
2. **Accurate optics.** Field of view, depth of field and framing follow from sensor size, focal length, aperture and focus distance.
3. **Accurate light.** Lights are specified in physical units and colour temperature, fall off by the inverse-square law, and can be evaluated with clay mode, reference spheres and false colour.
4. **Runs as a web page [decided]** on Linux, Windows, macOS, iPad and Android tablets, developed entirely from Linux [decided].
5. **Still shots [decided].** The first version produces a list of still shots, 4K frames and a PDF storyboard.

## 3. Non-goals for the first version

- Animation, timeline, keyframes, camera spline paths [decided: still shots are enough].
- React Native, Electron, Capacitor or any native wrapper [decided: web page]. Nothing in the design may block adding wrappers later.
- Accounts, server, cloud sync, collaboration [call].
- WebGPU renderer [call]: the chosen post-processing stack is WebGL2 only.
- USD/USDZ export [call]: listed in the original plan's formats but absent from its roadmap; deferred.
- Photoreal digital humans. Actors are previs-grade: right proportions, scale and silhouette, faces good enough to judge key and fill light.
- Physics simulation. Rapier is dropped [call]; snapping uses raycasts.

## 4. Anti-goals

These make the project a failure even if everything technically runs:

- Any human pose or body geometry authored as hand-written numbers by a model. Bodies and base poses come from real data only.
- A joint that can bend outside human range, a limb that changes length, or a limb that passes through the torso, another limb or the floor.
- A camera whose framing does not match the stated sensor and focal length.
- An exported frame that differs from the viewport (missing depth of field, wrong tone mapping, flipped).
- A desktop-only interface that is unusable by touch.

## 5. Platform and delivery

- A single web app, installable as a progressive web app, usable offline after first load [call].
- Scenes and imported assets are stored in browser storage on the device (Origin Private File System, with IndexedDB as fallback) [call]. Explicit export/import of a single scene bundle file (scene JSON plus its assets, zipped) moves work between devices [call].
- Touch-first: every action is reachable by finger or stylus; handles are finger-sized; nothing depends on hover or on a keyboard. Keyboard shortcuts exist as accelerators on desktop.
- Quality tiers (high / medium / low) control shadow-map size, ambient occlusion, depth-of-field quality and pixel ratio. The tier is chosen automatically from a short startup benchmark and can be overridden [call].
- The original plan's "60 FPS on integrated GPUs with 3 shadowed spots at 2048, 30 props and 2 actors" is a target to measure on the medium tier, not a guarantee [call].
- Early risk spike: before milestone M2 is designed in detail, the heaviest representative scene is run on a real iPad and a real Android tablet. Results may lower tablet tier defaults.

## 6. Stack

- Vite, React, TypeScript (strict).
- three.js with `@react-three/fiber` and `@react-three/drei`.
- Zustand with Immer for state.
- `postprocessing` / `@react-three/postprocessing` (pmndrs) for effects.
- `three-mesh-bvh` for fast raycasts (snapping, picking) [call].
- Tailwind CSS and shadcn/ui for panels.
- Zod for scene schema validation and migrations [call].
- Vitest for unit tests; Playwright for browser tests and image captures.
- `pdf-lib` or `jsPDF` for the storyboard (builder's choice).

Pin current stable versions at project start. The original plan's snippets use removed three.js APIs (`useLegacyLights`, `sRGBEncoding`, `encoding` on render targets); they are illustrations only and must not be copied.

## 7. Architecture

Four layers; dependencies point downward only.

```
ui/       panels, overlays, touch controls            (React, DOM)
engine/   R3F components, asset cache, effects, IK     (three.js)
store/    document + editor state, history             (Zustand)
core/     schema, maths, units, pose rules             (pure TypeScript)
```

- **`core/`** has no three.js or React imports. It contains the scene schema and migrations, lens maths, Kelvin-to-RGB, photometric unit conversion, joint-limit definitions and pose validation. Everything here is unit-tested.
- **`store/`** holds two separate things:
  - the **document**: the scene exactly as saved. Undoable.
  - **editor state**: selection, gizmo mode, view modes (clay, false colour), panel layout, quality tier. Not saved in the scene, not undoable.
- **`engine/`** renders the document. Components are projections of document nodes; they do not own scene truth. During a drag the gizmo mutates the three.js object directly for smoothness and commits one document change on release.
- **`ui/`** reads and writes the store only.

### 7.1 History

Patch-based undo/redo over the document using Immer patches, not hand-written command classes [call]. One user gesture (a drag, a slider scrub, a pose edit) is one history entry. History is per session and is not saved in the scene.

### 7.2 Assets and memory

- An asset cache keyed by content hash loads each GLB/HDRI once and hands out instances. It is reference-counted: GPU resources are disposed only when the last instance is removed. The original plan's `disposeSceneHierarchy` disposes shared geometry and must not be used as written.
- GLB loading supports Draco and Meshopt compression and KTX2 textures.
- Leak check: after adding and removing 50 models, `renderer.info.memory` geometry and texture counts return to baseline.

## 8. Scene document

The original schema is the starting point, with these changes:

- Rotations stored as quaternions [call].
- Assets referenced by content hash id, resolved through an asset table in the document; no raw URLs.
- `LightNode`: add `width`/`height` for area lights; `unit` is explicit per type (see section 10); barn-door parameters for spots.
- `CameraNode`: add near/far, aspect-guide choice.
- New `ActorNode`: body asset id, root transform, height scale, pose (per-bone local rotations for the standard skeleton), pins (see 11.4).
- New `ShotNode`: id, name, camera id, notes, per-shot overrides (section 12), captured thumbnail. The override mechanism exists in the document model from M0, even though the shot list UI arrives in M4 (M3 at first; renumbered when the tablet-first layout became M3).
- New `PropNode` for built-in primitives and reference spheres.
- **Hierarchy [call].** Every node has an optional `parentId`, so nodes can be grouped (furniture sets, a light on a stand). A prop can also be attached to an actor's bone (for example a hand), and then follows the pose. Transforms are stored local to the parent.
- Per-node `clayOverride` is removed; clay is a global view mode in editor state [call].
- Animation fields (keyframes, splines) are absent. The schema is versioned with migrations so they can be added later.

Round-trip rule: save then load reproduces an identical document (deep equality), covered by tests.

## 9. Camera and optics

- `CineCamera` wraps `PerspectiveCamera`. Inputs: sensor width/height (presets: Full Frame 36x24, Super 35 24.89x18.66, Micro Four Thirds 17.3x13, plus custom), focal length, f-number, focus distance.
- three.js `fov` is vertical. The camera view always shows the full sensor gate: the image is fitted inside the viewport with bars, so horizontal FOV equals `2*atan(sensorWidth / (2*f))` regardless of viewport shape.
- Acceptance: 50 mm on 36 mm width gives 39.6 degrees horizontal (to 0.1 degree).
- **Exposure [call].** The camera has ISO, shutter (angle or speed), f-number and ND filter stops. These give an exposure value that scales scene luminance before tone mapping, so opening the aperture brightens the image as well as narrowing depth of field. Shutter affects exposure only (no motion blur in a stills tool). An "auto-expose once" button sets ISO for a mid-grey average; there is no continuous auto-exposure, because it would defeat false colour. Defaults: ISO 800, 180 degree shutter at 24 fps, f/2.8, no ND. These fields are part of `CameraNode`. The exposure value at ISO 100 is `EV100 = log2(N^2 / t) - log2(ISO / 100) + ND` (N the f-number, t the shutter time in seconds, ND in stops), and the image is scaled by `1 / (0.694 * 2^EV100)` before tone mapping (section 19, decision 2).
- **Camera defaults [call].** A new camera is full frame (36 x 24 mm) with a 35 mm lens, f/2.8, focus at 3 m, ISO 800, 180 degree shutter at 24 fps, no ND, and the 16:9 frame guide. Choosing a sensor preset sets the width and height; editing either switches the preset to custom.
- **Sensor gate versus delivery frame [call].** The camera view shows the full sensor gate. The selected frame guide is the delivery frame: it is centred in the gate, using full gate width when the delivery aspect is wider than the sensor and full gate height when narrower. Stills and storyboard panels export the delivery frame only, at the chosen resolution; an option exports the full gate instead.
- Circle of confusion scales with the sensor (diagonal / 1500, about 0.029 mm for Full Frame) [call]. Hyperfocal distance and near/far limits of acceptable focus are computed in `core/` and shown in the inspector.
- Depth of field uses the pmndrs depth-of-field effect driven by those values, not three.js `BokehPass`.
- Frame guides: the full gate, 16:9 (the default), 1.85:1, 2.39:1, 4:3, with action-safe and title-safe lines.
- Split view: camera output beside a top-down schematic view.

## 10. Lighting, materials and monitoring

- Units, converted in `core/`:
  - Directional (sun/moon): lux; azimuth and elevation.
  - Spot: lumens in the UI, converted to candela for three.js; cone angle, penumbra, decay 2, barn doors.
  - Point: lumens, converted to candela.
  - Rect area (softbox/window): lumens or nits; width and height.
- Colour temperature 2000 K to 10000 K converted to RGB via a Planckian-locus approximation.
- Shadows: soft shadow maps for directional and spot lights, with shadow frustum fitted to scene bounds and both bias and normal bias set per light. **Rect area lights do not cast shadows in three.js.** First version: softboxes light correctly but cast no shadow, and the UI says so [call]. A paired hidden spot as a shadow proxy is a possible later addition.
- HDRI environment via PMREM. Lighting and background share one scale, set by the environment's illuminance in lux (section 17); the background can be hidden.
- Clay mode: global override to neutral grey (roughness 0.5, metalness 0), keeping normal maps and skinning.
- Chrome and matte reference spheres placeable in front of the active camera.
- Effect order: scene, ambient occlusion, depth of field, tone mapping (ACES Filmic), then false colour as an optional final view. Renderer tone mapping is off; tone mapping happens in the effect stack.
- False colour maps display-referred luminance to bands: clipped blacks purple/blue, 18% grey green, about 70 IRE pink, near-clipping yellow, clipped red. Exact band edges are the builder's to set from a published false-colour chart and document.
- Acceptance: measured illuminance from a spot at distance d and 2d differs by a factor of 4 (within 2%).

## 11. Actors

This section carries the project's highest quality bar.

### 11.1 Bodies

- Bodies are produced with MakeHuman / MPFB (Blender) and exported as GLB. They are never generated or sculpted in code.
- A starting cast of about six: adult female and male at short, average and tall heights, at true metric scale [call]. More builds and ages can be added as assets without code changes.
- Appearance [call]: each body wears simple, close-fitting neutral clothing and short hair modelled as part of the mesh, so collision volumes still match the silhouette. No wardrobe system. Skin tone is a material setting with a range of at least six tones, because false colour is used to judge skin exposure.
- The builder produces bodies and poses through a scripted, repeatable Blender pipeline kept in the repository [call]. The project owner signs off the contact sheets (11.6).
- All bodies share one standard skeleton and bone naming so poses transfer between them.
- Licence terms for MakeHuman output must be confirmed before assets are committed. This has not been verified.

### 11.2 Base poses

- The pose library is sampled from motion-capture data and retargeted to the standard skeleton offline, in Blender. No pose is hand-typed.
- Starting set of roughly 30 [call]: standing variants, sitting, kneeling, crouching, walking and running mid-stride, leaning, reaching, pointing, holding an object, lying, and a few two-person setups.
- Mocap source and its licence must be confirmed before use. This has not been verified.

### 11.3 Posing

- Limbs use an analytic two-bone solver with a pole handle for elbow and knee direction. Spine and neck use a short constrained chain. The original plan's CCDIK is not used.
- Every joint has range-of-motion limits defined in `core/` from published anatomical ranges: elbows and knees as hinges, shoulders and hips as swing-twist cones, wrists, ankles, spine and neck limited per axis. The solver cannot output a rotation outside limits; a handle dragged out of reach stops at the nearest valid pose.
- Bone lengths are constant.
- Direct rotation of a single joint is also available, clamped to the same limits.
- Head look-at target.
- Hands: a small set of preset hand shapes (relaxed, fist, grip, point, flat) rather than per-finger posing in the first version [call].

### 11.4 Pins

Any hand, foot or the pelvis can be pinned to a world point or to a point on another object. A pinned part stays put while the rest of the body is posed; if the object moves, the pin follows. Feet are pinned to the floor by default.

### 11.5 Collision

- Each body segment has a capsule or box collision volume.
- While posing, the solver rejects or pushes out of configurations where segments interpenetrate each other, the floor, or scene props (props use their BVH or bounding volumes).
- Actor-to-actor contact is allowed to touch but not interpenetrate.
- Scope [call]: collision is enforced only while posing a body. Moving a whole actor or a prop with the gizmo is never blocked, since blocking makes layout frustrating; any resulting interpenetration is highlighted in the viewport and listed as a warning. The anti-goal in section 4 applies to posing.
- Pins out of reach [call]: if a pinned object moves beyond the limb's reach, the limb extends as far as limits allow, the pin is shown as broken, and it re-engages when back in reach. The actor is never dragged along.

### 11.6 Proof of accuracy

Automated, run on every base pose for every body and on randomized handle drags:

1. Every joint rotation is inside its limits.
2. Bone lengths equal rest lengths (within 0.1 mm).
3. No segment-segment or segment-floor penetration beyond 5 mm.
4. Pinned parts are within 1 mm of their pins.
5. Standing height in metres matches the body's stated height.

Visual: each base pose on each body is rendered from front, side and three-quarter views into a contact sheet that a person reviews and signs off before the pose ships. Automated checks do not replace this review.

### 11.7 Deferred

Pose from a reference photo (in-browser pose estimation) is a later addition, not in the first version [call].

## 12. Shots and export

- **Per-shot blocking [decided].** Each shot remembers its own blocking and lighting, so an actor can be seated in one shot and standing in another.
- How it is stored [call]: the document has a base scene plus, per shot, a sparse set of overrides keyed by node id. Overridable per shot: camera and lens/exposure settings, actor transform, pose, pins and hand shapes, light transform and all light parameters including on/off, and prop transform and visibility. The set itself (walls, imported models' existence, environment HDRI) is shared by all shots.
- Editing rule [call]: with a shot active, edits to overridable properties are written to that shot only. A "apply to all shots" action pushes a value to the base scene and clears the overrides. Adding or deleting a node always affects all shots. The inspector marks values that are overridden in the current shot.
- A new shot starts as a copy of the currently active shot's overrides [call].
- The shot list panel switches the whole scene state between shots. The storyboard re-renders every shot from current data at export time; stored thumbnails are only for the shot list.
- Undo history covers override edits like any other document change.
- Still capture renders through the same effect stack as the viewport at the target resolution (default 3840x2160), in tiles where the device cannot allocate a full-size target. Acceptance: a capture downscaled to viewport size matches the viewport image within a small tolerance, and is not flipped.
- PDF storyboard: one panel per shot with frame, shot name, lens, aperture, focus distance and notes.
- Scene bundle export/import as in section 5.

## 12a. Built-in content [call]

A small starter kit ships with the app so a set can be blocked without importing anything:

- Parametric walls, floor and ceiling panels, with door and window openings.
- Simple dimensioned furniture blocks at real sizes: table, chair, sofa, bed, counter, car-seat pair. These give sitting and leaning poses something to rest on.
- Light presets with realistic output and beam values for common fixture classes (small LED panel, large softbox, fresnel spot, practical bulb, sun, moon).
- Three or four freely licensed HDRIs (interior, overcast exterior, sunny exterior, night), licence to be confirmed.

Detailed set dressing comes from GLB import.

## 13. Milestones

Each ends in something usable and is checked on a tablet-sized touch viewport.

| | Milestone | Usable result |
|---|---|---|
| M0 | Skeleton | Primitives on a metric grid, select, move/rotate/scale with snapping, undo/redo, save and reload, installable offline |
| M1 | Assets and lights | GLB import, all light types in physical units and Kelvin, shadows, HDRI, clay mode, reference spheres |
| M2 | Camera and monitoring | Cine camera, frame guides, depth of field, false colour, split view, quality tiers |
| M3 | Tablet-first layout | One stage screen on every device (Set, Light and Camera stages; press-and-hold rings; a settings drawer), a floor-plan editor, aimed lights and cameras, walls, scene boundaries, gels, bounce light and diffusion, the Camera stage's inset and camera grid (`2026-11-26-m3-tablet-first-layout-design.md`; decisions in section 21) |
| M4 | Shots and export | Shot list, 4K stills, PDF storyboard, printable plan symbols, scene bundle export/import |
| M5 | Actors | Cast, pose library, constrained posing, pins, collision, proof suite |

The actor asset pipeline (11.1, 11.2) is offline Blender work with licence checks and can start in parallel with M0 [call]. A tablet performance spike happens before M2. M3 was inserted after M2 (owner, 2026-11-26): shots and export moved to M4 and actors to M5.

## 14. Left to the builder

- Folder and file layout inside the four layers.
- Panel layout and visual design, within the touch-first rule.
- PDF library, exact false-colour band edges, shadow bias values, tier thresholds.
- The exact joint-limit table, provided its source is cited in the code.
- Whether collision is resolved by rejection or push-out, provided the tests in 11.6 pass.

## 15. Distribution and test devices

- **Commercial distribution [decided].** Every shipped asset (bodies, mocap-derived poses, HDRIs, fonts, starter kit) must carry a licence that permits commercial use and redistribution inside the app. Each asset's source and licence is recorded in an `ASSETS.md` ledger in the repository. If no acceptable mocap source is found, the fallback is to commission or record poses; hand-typed poses remain forbidden.
- **Test devices [decided].** The project owner has an iPad and an Android tablet and runs the tablet spike and per-milestone touch checks on them, loading the app over the local network.

## 16. Open items needing confirmation

- MakeHuman output licence and mocap source licence for commercial use (sections 11.1, 11.2). Not yet verified.
- Real-device tablet performance (section 5). Not yet measured.

## 17. Decisions added while planning M1 (all [call])

- **Layout view and Lit view.** The viewport has two view modes (editor state, not saved). Layout view uses a fixed, non-physical work light and ignores scene lights, environment and exposure, so a set can be blocked before it is lit. Lit view uses only the scene's lights and environment, with exposure. A scene with at least one light, or with an environment image, opens in Lit view.
- **Interim exposure.** Until M2 gives cameras ISO, shutter, aperture and ND, the scene stores one exposure value, `environment.exposureEv` (EV at ISO 100). The image is scaled by `1 / (1.2 * 2^EV)` before tone mapping (superseded in M2: the constant is 0.694, see section 19). An "Auto" button meters the rendered frame once and sets EV so the average luminance lands on 18% grey. There is no continuous auto-exposure. M2 migrates this value onto cameras.
- **Spot lumens to candela.** A spot's lumens are the total flux through the beam as rendered, soft edge included: `cd = lm / omega`, where `omega = 2*pi*((1 - cosP) + (cosP - cosHalf)/2)`, `cosHalf = cos(coneAngle/2)` and `cosP = cos((coneAngle/2) * (1 - edgeSoftness))`. With a hard edge this is the plain cone, `2*pi*(1 - cosHalf)`. Narrowing the beam or softening its edge at the same lumens raises the centre intensity, as on a real fixture; the inspector shows the centre intensity in candela. (Revised during M1: the first version ignored the soft edge and under-delivered up to half the stated lumens.) Point: `cd = lm / (4*pi)`. Soft box: `nits = lm / (pi * width * height)`. Sun: lux directly.
- **Stated output is photometric at every colour temperature.** The light's colour is the kelvin colour scaled so its luminance is 1, so 1000 lm is 1000 lm at 2700 K and at 10000 K. (Revised during M1: the first version normalised the colour's largest channel and lost up to 60% of the output at warm temperatures.)
- **Known limitation, accepted:** a soft box reads about 4% (0.06 stop) brighter than a sun, spot or point light of equal illuminance on a non-metal surface, because the renderer applies an energy-conservation factor to those lights and not to area lights. See `docs/known-limitations.md`.
- **HDRI calibrated in lux.** An HDRI's pixel values are relative. At import the app integrates the upward-facing irradiance of the image; the user sets the environment's horizontal illuminance in lux, and the image is scaled to match. The background uses the same scale.
- **Shadow limit.** At most four lights may cast shadows at once; the UI refuses a fifth and says why. Soft boxes never cast shadows (section 10).
- **Barn doors are deferred** to a later milestone. They need a projected mask on the spot light and are not part of the M1 result in section 13.
- **Light presets** ship with typical values for each fixture class. They are estimates, not manufacturer data, and are kept in one file so they can be corrected.
- **Assets are stored once, by content hash,** shared between scenes. A file is removed only after it has been seen unreferenced by every scene on two checks at least 24 hours apart and is itself at least 24 hours old; what counts as referenced is read from each scene's own contents, including its asset table. If any scene cannot be read, nothing is removed.
- **Missing assets.** A scene whose model or HDRI file is missing still opens: the model shows as a labelled placeholder box and the scene keeps its reference.

## 18. Decisions and corrections made while building M1 (all [call])

Rendering and view
- **The viewport draws only when something changes** (document, editor state, camera, an asset loading, an interaction). An idle scene draws no frames.
- **Auto exposure meters what the user sees.** It averages the pixels covered by the scene and by an image background that is shown; empty plain background is left out. It is a one-shot.
- **Adding the first light sets the exposure once,** in the same undo step, only when the scene had no light source at all (no lights and no environment image).
- **Exposure convention.** In M1 the stored EV mapped `1.2 * 2^EV` nits to full scale (the saturation-based relation), about 0.8 stop from a handheld reflected-light meter. Settled in M2: see section 19, decision 2.
- **The Lit-view floor is an ideal matte 18% grey card** (see `docs/known-limitations.md`).
- **Clay mode keeps cut-outs:** masked surfaces stay cut out and cast the same shadows.

Lights and shadows
- **Point lights cast shadows too,** using half the selected shadow size per cube face, capped at 1024, because they render six directions.
- **Shadow cameras** fit near and far by depth along the light's axis (the first formula, by distance, clipped casters).
- **A sun or moon shines from where it is placed toward the centre of the grid; its stored rotation is not used.**

Environment images
- **Import limit 4096 by 2048;** larger files are refused with a message naming the limit. Images above 2048 by 1024 are reduced at load with an area filter and re-normalised, to fit tablet memory.
- **Calibration survives the GPU's value limit:** the image is normalised to unit horizontal illuminance before it is stored in half-float form. A sun too bright to store is limited, with total light kept exact and a notice in the panel (see known limitations).

Storage and failures
- **No file a scene may still need is deleted** (the two-phase rule in section 17).
- **A scene stays on screen when saving stops:** loaded models and skies remain; files not yet loaded show as loading, never as missing.
- **Moving scenes from fallback storage to file storage** must complete before the app starts on file storage. Revised in M2: when the move cannot complete (a full disk, an unreadable record), the app runs on the fallback storage, where every scene is, says "Your scenes are still in this browser's older storage. Moving them will be tried again next time.", and tries again at the next start. Start-up fails with Retry only when no usable storage can be opened, or when file storage was used before and now fails.
- **A scene saved by a newer version** can be downloaded or left, not deleted from the recovery dialog.

Interface
- **A tap outside an open menu only closes the menu.**
- **The toolbar is always one row;** it scrolls sideways when it does not fit. The save status sits in the header.
- **Warning banners overlay the viewport only,** never the panels.

Deferred to M2
- **Looking up at the sky.** The editor camera cannot go below the floor, so the view's top edge reaches at most about 24 degrees above the horizon. M2's scene camera aims freely.
- **Shared engine state assumes one viewport** (object registry, tap claim, frame requests, metering, shadow fitting, camera pose). M2's split view needs one canvas with two views, or per-view state; the plan must choose.
- **Meshopt and KTX2 model compression are configured but untested;** only Draco has a fixture. Done in M2: generated Meshopt and KTX2 fixtures load offline in e2e tests.
- **Bundled third-party licence texts** (the UI font's OFL, the decoders' Apache 2.0) are recorded in `ASSETS.md` but not yet shipped with the build. Done in M2: they ship under `public/licenses/`.

## 19. Decisions made while planning M2 (all [call], the planner's calls)

Recorded from the M2 plan (`docs/superpowers/plans/2026-11-12-m2-camera-and-monitoring.md`, "Decisions made in this plan"). The scene is at version 4: cameras are `CameraNode`s, and the document names its active camera (`activeCameraId`, not overridable per shot in M2).

1. **Split view is one canvas with two rectangles**, not two canvases. The editor view keeps all interaction; the camera view is a display. Layouts: Editor, Camera, Split (side by side on wide screens, stacked on narrow ones).
2. **Exposure convention matches a handheld meter.** A camera's exposure value at ISO 100 is `EV100 = log2(N^2 / t) - log2(ISO / 100) + ND`. The image is scaled by `1 / (0.694 * 2^EV100)`, the constant chosen so that a scene whose average luminance a reflected-light meter with K = 12.5 reads as that EV is rendered at 18%. Stored M1 exposure values are raised by `log2(1.2 / 0.694)` (about 0.79) in the migration to version 4 so every scene looks the same. The exposure field's range moves with them, from -6..20 to -5.2..20.8 (to tenths), so the brightest and darkest images, and Auto on a scene too dark to meter fully, stay M1's to within 0.01 stop; a migrated value is clamped to that range (only M1's -6 to -5.99 is affected). A new scene's exposure is EV 8.79 (M1's EV 8 raised). Recorded while implementing Task 1: the range move is the implementer's call, needed because Auto on a dim scene clamps at the floor.
3. **Two exposures.** Each camera has its own exposure from ISO, shutter, aperture and ND, used in the camera view. The scene keeps one viewer exposure for the editor view. A camera's Auto sets its ISO; "Copy to viewer" copies the camera's EV to the editor view.
4. **Depth of field is computed from the thin-lens formula**, not an artistic blur: the blur circle on the sensor for an object at distance d with focus at s is `f^2 * |d - s| / (N * d * (s - f))`.
5. **False colour is read from the displayed signal** (after tone mapping, as a percentage of full scale) with these bands: 0 to 2.5 purple, 2.5 to 4 blue, 38 to 42 green, 52 to 56 pink, 97 to 99 yellow, 99 to 100 red; everything else is shown as grey at its own brightness. These follow a widely used camera false-colour scheme and are the planner's choice of numbers; they sit in one core table.
6. **The camera aims freely** (including up at the sky). The editor camera's orbit limits are unchanged. "Set from view" copies the editor view onto the selected camera, and "Look through" switches the layout to the camera.
7. **Quality tiers** (High, Medium, Low) cap the pixel ratio, shadow map size and depth-of-field sample count. The tier is picked from a short timing test at first start, stored on the device, and can be changed by the user.
8. **Barn doors, shot lists, stills export and the starter kit are not in M2.**
9. **2026-11-13, replaces 5 (controller's ruling in Task 6): false colour follows the Rec. 709 video signal for the camera's exposure, not the on-screen picture.** The signal is the Rec. 709 luma (0.2126, 0.7152, 0.0722) of the BT.709 OETF (4.5 L below 0.018, else 1.099 L^0.45 - 0.099) applied per channel to the exposed scene-linear value (radiance times the camera's exposure scale, times coverage), in percent, clamped to 0..100. A correctly metered 18% reflector reads 40.9% (green). The picture itself is unchanged (ACES Filmic and sRGB). Under the display signal 18% grey read 49.9% (between green and pink) and red began 5.2 stops over grey. Bands: as in 5, except yellow, which is 90 to 99 (97 to 99 is 0.06 stop wide under this signal). The band table is replaced by 10. Between bands a pixel shows grey at its signal value. In bright highlights the picture (ACES) can still show detail where false colour is red; the renderer has no sensor model, so red means "over Rec. 709 white" (or beyond what the half-float image can store), not a particular camera's clipping.
10. **2026-11-13, replaces 9's band table (controller's ruling in Task 6, fix round 2): the false-colour bands are anchored in stops from 18% grey.** The conventional percentages belong to a camera maker's own display curve; on the bare BT.709 signal they left −4.3 to −0.19 stops and +0.83 to +2.17 stops uncoloured, which is where key-to-fill ratios and skin exposure are judged. The table (`FALSE_COLOUR_BANDS` in `src/core/optics/falseColour.ts`) stores every edge in stops; percentages are derived through the OETF, so the legend's percent and stops always agree and the shader still receives percentages from the core table. Lower edges inclusive, upper exclusive, the last band includes 100%:

    | Band | Stops from 18% grey | Signal | sRGB |
    |---|---|---|---|
    | purple | below −5 | 0 to 2.531% | 0.55, 0.15, 0.85 |
    | blue | −5 to −13/3 | 2.531 to 4.018% | 0.10, 0.35, 1.00 |
    | teal | −13/6 to −11/6 | 15.944 to 18.776% | 0.00, 0.50, 0.50 |
    | green | −1/6 to +1/6 | 38.327 to 43.612% | 0.10, 0.80, 0.20 |
    | pink | +5/6 to +7/6 | 55.981 to 63.199% | 1.00, 0.55, 0.75 |
    | orange | +11/6 to +13/6 (to +2.1 until 2026-11-26, see section 20) | 80.095 to 89.956% | 1.00, 0.46, 0.00 |
    | yellow | +13/6 to +2.45 | 89.956 to 99.183% | 1.00, 0.90, 0.10 |
    | red | above +2.45, and clipped pixels | 99.183 to 100% | 0.95, 0.10, 0.10 |

    Teal and orange were chosen to stay apart from their neighbours under simulated protanopia, deuteranopia and tritanopia (Machado 2009; CIELAB ΔE at least 21.8 between neighbours in exposure order); the legend always names each band.

## 20. Decisions and corrections made while building M2 (all [call])

Recorded from the M2 ledger (`.superpowers/sdd/2026-11-12-m2-camera-and-monitoring/progress.md`): the controller's rulings and the corrections the build forced. Each entry gives the decision, its reason, and the cost if it is wrong. Where an entry changes something in section 19, it says so; section 19 is left as planned.

Cameras and optics
- **New cameras are placed in view, aimed at the orbit target** (2026-11-12, corrects the plan's fixed default). A new camera rests where a reference ball would (the floor point the editor view looks at, moved clear of objects), lifted to 1.6 m, stepped aside from any existing camera, and turned so its −Z points at the orbit target with pitch and no roll. Reason: a level camera at a fixed spot started off screen or looked over the objects at an empty frame. Cost if wrong: a new camera starts close (about 1.5 to 2 m) and pitched down 40 to 50 degrees; the owner may prefer eye level and further back.
- **Focus distance is measured from the lens** (the camera node's origin, the centre of projection), and depth of field focuses on a plane at that distance along the optical axis (2026-11-12). Reason: then the focus distance equals distances measured in the scene and the frustum's focus plane sits exactly there. Cost if wrong: a focus mark measured from the film plane reads about one focal length longer (1.7% at 50 mm and 3 m; see known limitations).
- **"Look through" makes the camera active and switches the editor layout to Split** (2026-11-12; section 19, decision 6 says it switches to the camera). Reason: the user keeps the editor view to work in while seeing the shot. Cost if wrong: one tap more to reach the full-screen camera layout.
- **A camera's EV100 is never clamped to the viewer's range** (2026-11-12). Reason: realistic daylight settings (EV100 up to about 36 over the schema's ranges) already exceed the viewer's range. Cost if wrong: none found.

Views and the camera view
- **Uncovered camera-view pixels are black**, not the editor's grey, and "Show background" applies to both views (2026-11-12). Reason: the camera view shows a picture, and empty space in a picture is black. Cost if wrong: a scene with no environment shows a black sky in the camera view, which can be mistaken for a fault.
- **A clipped or non-finite camera-view pixel is shown white** and flagged for false colour (2026-11-12). Reason: half float holds at most 65504; grey highlights at a high EV were wrong. Cost if wrong: the sharp step at 65000 cd/m² (see known limitations).
- **Without half-float render targets the camera view draws directly** (the "direct" pipeline), and depth of field and false colour say they are not available (2026-11-12). Reason: those passes need the linear image. Cost if wrong: on such a device the camera view has no blur and no false colour.
- **An editor-only frame presents the kept camera image** instead of rendering the camera view again (2026-11-13). Reason: orbiting in Split re-rendered both views every frame (172 ms a frame on the emulated iPad; 59 ms after). Cost if wrong: a stale camera view if a scene change ever reached the picture without marking it changed (none found; flagged for the final review).
- **The false-colour legend may shrink the gate** when no bar beside or under it has room, measured from the legend's content (2026-11-13). Reason: the legend must never cover the picture. Cost if wrong: the camera view is a little smaller while false colour is on.

Depth of field
- **The far blur reconstructs continuously** (linear taps and blended prefiltered levels), and the largest blur drawn is chosen by image quality at real tablet gate widths: 16% of the image width at High and Medium, 12% at Low, with "Blur limited" shown (2026-11-13). Reason: the first version's nearest-texel levels drew blocky, stair-stepped blur on large gates. Cost if wrong: very strong defocus (long lenses wide open, very close objects) looks less blurred than the lens makes it.
- **The faint line at mixed-blur silhouettes is accepted for M2** (about 4% of the edge's contrast in the measured scene; 2026-11-13). Reason: it is inherent to a gather blur; the exact fix, lens-sampled accumulation, belongs with the stills export (M4 since the renumbering in section 13). Cost if wrong: a faint line along a less blurred object in front of a much more blurred, varying background.
- **"Rendering depth of field…"** shows while the blur's programs compile; the camera view meanwhile presents the image without blur, and the browser tests wait for the blurred frame (2026-11-13). Reason: compiling took seconds on the software renderer, and an unexplained sharp frame looked like a fault. Cost if wrong: a brief note on first use and after a quality change.

Memory and quality tiers (section 19, decision 7)
- **The camera view has memory budgets in core** for its image and its depth of field, applied by giving up multisampling first (4, 2, none), then rendering below the gate's resolution, and depth of field working on a capped image with in-focus pixels taken from the full one; depth of field's targets are freed when it is off or no camera view is shown (2026-11-12). Reason: unbudgeted, a full-screen 12.9-inch iPad gate took 583 MiB, enough for Safari to reload the page. Cost if wrong: edges step by a device pixel on the largest gates.
- **The budgets depend on the tier and on the device's class** (2026-11-24): a touch device (coarse primary pointer, no fine pointer) never exceeds 128 + 64 MiB at any tier; a desktop at High may use 192 + 128 MiB. Reason: the only memory hint (`navigator.deviceMemory`) exists in Chrome over HTTPS alone, never on an iPad or the LAN address. Amended 2026-11-26 (ruling R8-5): the device counts as touch whenever `navigator.maxTouchPoints > 0` and `(any-pointer: coarse)` matches, so a tablet with a trackpad keeps the safe budget. Cost if wrong: a touch-screen laptop gets the smaller budget at High.
- **The start-up timing test measures the per-gather cost** (two loads, one gather and a chain, their difference) and predicts a picture-changing frame on the screen's largest gate at each tier, choosing the highest tier predicted within 40 ms; only a measured result is stored (2026-11-24; adds to decision 7). Reason: a single timed frame was dominated by the read-back's fixed synchronisation and Safari's 1 ms timer steps, and ignored the screen's size. Cost if wrong: the factors come from a desktop GPU and the software renderer only; a tablet may get a tier too high or too low until the owner's readings (`docs/manual-checks/m2-tablet.md`) recalibrate them.
- **The browser tests start from a stored High result** written by the test fixture, with no automation check in the product (2026-11-24). Reason: product code should not behave differently under automation. Cost if wrong: none.

Exposure and monitoring
- **False colour bands the Rec. 709 video signal for the camera's exposure, with stop-anchored bands:** see section 19, decisions 9 and 10 (2026-11-13; they replace decision 5). Amended 2026-11-26 (final fix wave): orange extends from +2.1 to +13/6 stops (87.901% to 89.956%), ending where yellow starts, so a matte white of about 78 to 81% reflectance (the acceptance scene's 80% cubes) reads orange instead of falling uncoloured between the two bands.
- **The viewer exposure's range is −6 to 24 EV** (2026-11-13; corrects section 19, decision 2's −5.2 to 20.8). Reason: the interim range kept M1's images identical across the constant's change, and Task 7, which reworked exposure, widened it to round numbers that hold every migrated value without clamping (an M1 EV of −6 migrates to −5.21). Cost if wrong: none.
- **Auto is one-shot, sets only the ISO, and meters the covered pixels of the selected camera's gate before depth of field** (2026-11-13; refines section 19, decision 3). Empty space does not count; aperture, shutter and ND are held; when the ISO range cannot reach 18% the note says how far off it is and which ND or aperture change would do it. The button is named "Auto ISO". Reason: the planner's decision, kept simple for M2; the pre-blur average differs from the post-blur one by at most 0.22% and is available at once. Cost if wrong: in sunlight a new camera clamps at ISO 50 (6.1 stops over) until ND is added; a cinematographer may expect Auto to solve for ND or aperture (proposed for a later milestone with a "light needed" read-out and a spot meter).
- **"Copy to viewer" clamps to the viewer's range and says so** (2026-11-13). Reason: a camera's EV100 can exceed the viewer's range. Cost if wrong: none.

Storage and assets
- **When IndexedDB is the remembered storage and fails to open, start-up fails with Retry** rather than running on OPFS; OPFS without IndexedDB is allowed only when no storage was ever remembered (2026-11-12; adds to section 18's storage rules). Reason: running on OPFS would open a stale partial copy for editing and lose the IndexedDB edits silently. Cost if wrong: a user whose IndexedDB is briefly unavailable sees Retry.
- **The move to OPFS replaces an OPFS scene with a newer IndexedDB copy only while IndexedDB is the remembered storage, and scenes deleted meanwhile stay deleted** (tombstones whenever running on IndexedDB with OPFS supported; 2026-11-12). Reason: a completed move must never resurrect a deleted scene or overwrite newer work. Cost if wrong: none.
- **The KTX2 transcoder's bundled Zstandard is shipped with its own licence and Meta's notice** (2026-11-12). Reason: three's Basis transcoder contains Zstandard. Cost if wrong: none; an in-app licences page is still to come (the texts are served under `/licenses/`).
- **A model parsed before the renderer exists waits for the KTX2 transcoder's GPU check** (2026-11-13, a defect fixed). Reason: such a parse lost its KTX2 textures, so a stored scene opened at start-up could show a model untextured. Cost if wrong: none.

Touch
- **The viewport cancels its own touch moves** (2026-11-13, a defect fixed). Reason: Chromium turned a touch drag released while moving into a fling, and a tap during the fling gave no click, so an Undo or a hierarchy tap right after a gizmo flick was lost (83 of 150 runs failed before, none of 480 after). Cost if wrong: none found; Safari on a real iPad is on the owner's checklist.
- **The gizmo and the orbit follow only the pointers of their own gesture** (2026-11-26, fixes a defect present since M0). Reason: three-stdlib's controls follow every pointer's moves and releases on the document, so a finger on the toolbar or a second finger ended and committed a gizmo drag half way, made the orbit jump, or stopped it with the finger still down. They are given a stand-in element (`src/engine/gesturePointers.ts`) that passes them only the events of the pointers they took up (the gizmo: the press that started a drag, so a resting palm blocks no pen; the orbit: every press while enabled, for its pinch) and gives them every release or cancel of those pointers through its own document listeners, so the two never disagree; a cancelled gizmo drag ends as a release would, and the window losing focus ends nothing (amended 2026-11-26, round 2 of the fix wave). Cost if wrong: none found; a tap made with a second finger still gets no click in Chromium (known limitations).
- **A gizmo press updates the gizmo's matrices before it starts the drag** (2026-11-12, fixes a defect present since M0). Reason: on touch (no hover before the press) the first move-handle drag after a selection started from a stale plane and moved the object by up to 0.9 m too far. Cost if wrong: none; the scale handles share the code and were not measured.

Testing
- **The browser tests render on the machine's GPU** (Chromium full headless, ANGLE on Vulkan), at most four at a time; `LIGHT_STUDIO_SOFTWARE_GL=1` falls back to the software renderer (2026-11-24). Reason: the software-rendered suite took 23 minutes and froze the owner's desktop; on the GPU it takes about 14, closer to the tablets, which all render on GPUs. Cost if wrong: a defect only the software renderer shows would go unseen.
- **Fix rounds run only the touched specs; the complete suite runs once at the end of each task and before a merge** (plus the memory project), always at low priority, one Playwright process at a time (2026-11-24, the owner's rule). Reason: running the complete suite on every commit was too slow and made the owner's machine unresponsive. Cost if wrong: a regression in an untouched area is found at the end of the task instead of at once.

Found by the M2 acceptance test (2026-11-26, awaiting the controller's ruling)
- **After Set from view, the camera's own body covered the editor view** (fixed 2026-11-26, ruling R9-1). The editor camera was inside the camera's helper, and its lens, drawn in the active camera's orange, filled 50 to 64% of the editor view in Split until the view was orbited away. Now a camera's helper is not drawn in the editor view (nor tappable there) while the editor camera is inside its pick volume plus 0.3 m, decided in each drawn frame; it stays selectable in the hierarchy. Cost if wrong: a camera looked at from closer than 0.3 m disappears.
- **Auto's whole-frame average does not put an 18% grey ball's lit face on green** in the acceptance scene: it reads 0.52 to 0.57 stop under (see known limitations, "Auto ISO meters the whole frame").

## 21. Decisions and corrections made while building M3 (all [call] unless marked as the owner's)

Recorded from the M3 ledger (`.superpowers/sdd/2026-11-26-m3-tablet-first-layout/progress.md`): the owner's choices and the controller's rulings. The M3 design (`2026-11-26-m3-tablet-first-layout-design.md`) holds the plan; each entry here gives a decision taken while building it, its reason, and the cost if it is wrong.

The layout and the switch-over
- **One stage screen, the only layout** (owner, 2026-11-26 and 2026-11-29). The classic toolbar and side panels are removed; old links with `?layout=new` (or any other `layout` value) open the stage screen, and a layout choice stored on a device is ignored. Reason: one layout on every device (the M3 design, section 2); friends have links with `?layout=new` in them. Cost if wrong: a desktop user who preferred the toolbar has only the rings, the Add button and the keyboard shortcuts.
- **The owner's iPad check runs alongside the switch-over**, against `docs/manual-checks/m3-tablet.md`, and gates the merge to `main` (owner, 2026-11-29). Reason: `main` never carries a half-old layout. Cost if wrong: the switch-over is reverted on the branch.
- **Everything the toolbar offered stays reachable by touch.** Snap, Move step and Rotate step are behind a "Snap" item on the Set and Light rings (2026-11-27); Action safe, Title safe and Centre cross are under the frame guide in the camera's drawer (Camera ring, Frame guides; 2026-11-29); the quality settings are headed with the tier in use ("Quality: Auto (High)"), as the toolbar's control was named (2026-11-29). Keyboard shortcuts (W, E, R, Delete, Ctrl+Z, Ctrl+Shift+Z, Ctrl+D, Escape, and 1, 2, 3 for the stages) keep working. Cost if wrong: one more ring item or drawer row.
- **Auto meters at least 256 px on the short side of what it meters** (2026-11-29; it was 256 px on the long side). Reason: the stage screen's editor view fills a wide window, and a target 160 px tall sampled a small bright source so coarsely that Auto jumped by over half a stop when the view turned by a pixel. The camera's Auto ISO samples more densely too (a 3:2 sensor at 384 × 256 instead of 256 × 171); no formula changed. Cost if wrong: a slightly larger one-shot render per Auto.
- **The Add button's ring opens beside the button**, clear of it and inside the visible scene; a hold's ring opens at the finger (owner checkpoint 1, 2026-11-27). Reason: in Split view the ring appeared in the editor half, far from the button. Cost if wrong: none.
- **A moving finger never becomes a hold, and a hold on a gizmo handle opens a ring without moving the object** (owner checkpoint 1). The long-press callout and text selection are suppressed. Cost if wrong: none found on the iPad.
- **Lit view falls back to Layout view when the scene has no light left** (the last light deleted or hidden, no environment); undoing the delete brings Lit back (owner, 2026-11-27). Reason: removing every light left a black screen. Cost if wrong: the owner may prefer a view bound to the stage.
- **"Close camera view"** is a 44 px button on the camera view's corner in every stage. Closing is temporary in the Camera stage (entering it again shows its layout), while a layout chosen on the Camera ring is kept for the session (owner, 2026-11-27 and 2026-11-29). Reason: there was no way back from Look through, and then a closed camera view never came back. Cost if wrong: one rule.

The plan, aiming and walls
- **The Plan / 3D choice is one for all stages** (owner checkpoint 2, 2026-11-28; replaces the per-stage memory in the M3 design's 7.2). Reason: the owner adds lights and cameras in the plan. Cost if wrong: a per-stage choice comes back.
- **The plan shows where each light shines** (a spot's wedge or floor pool, a soft box's half disc, a bulb's circle, with the spread angle) and a camera's field of view as a wedge; a tap on empty floor marks with a cross where the Add button adds next (owner, 2026-11-28). Reason: lighting is planned by beam, and the Add button's placement was a guess. A sphere and a cylinder are shaded differently, so they read apart from above. Cost if wrong: none.
- **Lights, cameras, boards and frames added from a ring arrive aimed** at the nearest object's centre at 1.6 m (or 3 m ahead on an empty floor), as the M3 design's 7.6 says; turning one directly (its rotation fields, the 3D rotate gizmo, the plan's rotate handle) frees it, and Aim gives it a target ahead of it again. A sun or moon is never aimed. Cost if wrong: a light added for a low object points over it until its target is dragged down in the side view.
- **A camera from a ring aims at the middle of the nearest object** (its bounding box's centre, at its own height) instead of 1.6 m over it, so the object is in frame; lights keep the M3 design's 1.6 m, and on an empty floor a camera still aims 3 m ahead at 1.6 m (controller ruling, 2026-11-29).
- **Walls are drawn in the plan**, own the plan's presses while drawing (no ring opens), are not aim candidates, and are joined at shared corners by extending each wall by half its thickness (2026-11-28; not mitred, see known limitations). Cost if wrong: a notch at corners that are not square.

Scene versions (every published scene keeps opening and looking the same)
- **Version 5: gels** (owner, 2026-11-28): named gels (CTO, CTB, plus and minus green, colours) and a custom colour, dimming realistically (a CTO or CTB by its transmission). **Version 6:** targets (the plan's version 5 moved up by one). **Version 7:** walls. **Version 8:** scene boundaries. **Version 9:** bounce light, boards and frames. Reason: M3 was published to the owner's devices between the steps, so each change needed a version of its own. Cost if wrong: none (one migration each).
- **Scene boundaries** (owner, checkpoint 1): a scene has a width, depth and height, chosen when it is created (Small room, Studio, Sound stage, Outdoor; Sound stage, 20 × 20 × 8 m, by default) and changed in the Environment drawer; position fields are sliders with number fields from edge to edge, and every move stops at the edge (a sun is exempt). A move holds only the axes it changes. An older scene gets boundaries fitted to its content plus 1 m. Reason: the owner asked for bounded sliders instead of free numbers. Cost if wrong: an object outside a boundary on purpose stays outside only on the axes not moved.

Light
- **Bounce light, approach A** (owner, 2026-11-28): fast and approximate, for the iPad. One bounce: each bouncing surface (walls, the floor, flat prop faces, models as a coarse fill, bounce boards) becomes a soft area light of the light it receives × its reflectance × its colour; the strongest 12, 8 or 4 are kept by quality tier; they cast no shadows. Bounce boards (white poly, silver, gold, black flag) and diffusion frames (¼, ½ and full grid) are objects of their own, drawn in the plan with the beam cut at the frame. Bounce light is on in a new scene and off in a migrated one (so it looks the same). An exact path-traced still render (approach C) is a possible later milestone. Reason: real time on the iPad. Cost if wrong: see the known limitations (no bounce shadows, one bounce, one blurred frame shadow).
- **A light fully behind a frame still casts a soft shadow** (2026-11-28), through a shadow-casting soft light at the frame. Reason: previs credibility. Cost if wrong: the renderer rebuilds its programs once when a frame enters or leaves a beam.
- **A white 4 × 4 board at 1 m gives a fill about 2.9 stops under the key** (2026-11-28): accepted after deriving it (half the key caught, 85% reflectance, about 30% passed on). Cost if wrong: one constant, after the owner's eye.

The Camera stage
- **At most four cameras** (owner, 2026-11-27): the Camera item and Duplicate say so when the scene is full. Reason: each camera may get a tile of its own on screen. Cost if wrong: a scene with more angles needs a second scene.
- **The Camera view with two to four cameras is a grid of every camera**; a tap on a tile selects its camera, and the tiles share one memory budget (owner, C1-9). **The single camera view shows the selected camera, else the one nearest the selected object, else the first added**, without changing the saved active camera (owner, C1-11). The Camera stage opens with the camera view large and the editor (Plan or 3D) inset at the bottom left; "Swap views" exchanges them, and the inset stays editable, so a tap on it selects rather than swaps (2026-11-29). Cost if wrong: the owner may want a tap on the inset to swap; trivial to add.

Fine moves and turns (`2026-11-29-fine-transform-design.md`; ledger `.superpowers/sdd/2026-11-29-fine-transform/progress.md`)
- **Snap is off by default, and counts from the drag's start** (owner, 2026-11-29): with Snap on (or Ctrl or Cmd held), a move goes in whole move steps from where the object was when the drag began, and a turn in whole rotate steps from its starting angle; it no longer rounds to a world grid. The same in 3D and the plan. Reason: a box at 1.23 m jumped to 1.2 the moment it was touched. Cost if wrong: the owner turns Snap on per session.
- **Fine is a tenth** (owner, 2026-11-29): with Fine on (the Transform bar's toggle, or Shift held), a move or turn follows the pointer at 0.1 of its amount, as in Blender; turning it on or off mid-drag continues from where the object is, without a jump. Cost if wrong: one constant.
- **A gizmo ring turns by the angle swept round the object, 1:1** (owner, 2026-11-29): half a turn of the finger round the object is half a turn of it, instead of three's speed scaled by distance; the plan's rotate handle does the same. Cost if wrong: one constant (`TURN_GAIN`).
- **The brief's relative-snap example was a typo; the formula governs** (ruling R3, 2026-11-30): from 1.23 with a 0.1 step, a 0.04 move stays at 1.23 and a 0.07 move gives 1.33. Cost: none.
- **The readout's units** (ruling R4): below 10 cm one decimal of a centimetre, dropped when it is .0 ("−4 cm"); whole centimetres up to 1 m; metres with two decimals beyond. Cost: cosmetic.
- **Walls keep their own snapping, whatever the Snap toggle** (ruling R5): drawing a wall and dragging a corner snap to 15° from the wall's other end, and ends snap onto other walls' ends within 15 cm; Fine (the toggle or Shift) frees the angle, and the ends still snap. Reason: the spec keeps walls' corner snapping, and with Snap now off by default walls would otherwise lose it. Cost if wrong: one condition.
- **The rotate-ring test was rewritten to the swept angle** (ruling R6): the spec replaces three's turn speed, so the old expectation no longer held; its tolerance is unchanged. Not a weakened test. Cost: none.
- **A gizmo ring turns about its world axis, and the outer ring about the eye, with the swept angle and Snap like X, Y and Z** (ruling R7). Only the free trackball turn keeps three's own (see known limitations). Cost if wrong: small.
- **The readout shows the change the object got**, after the scene's boundaries held it, not the one the pointer asked for (ruling R8). Reason: the readout is there for precision; overstating at a boundary misleads. Cost: none.
- **Fine toggled mid-drag and a turn past 180° have end-to-end tests** (ruling R9): Shift pressed mid-drag (desktop) and a ring turn whose finger goes behind the centre (three device projects); the touch toggle mid-drag is covered by unit tests. Cost: two tests.
- **The plan's target-dot drag follows the same rules** (ruling R10): Fine, Snap from where the target started, and the live readout, as for dragging an object. Reason: "the plan follows the same rules". Cost if wrong: a trivial revert to a plain drag.
- **The rotate handle's arrow keys turn by one rotate step from the current angle** (ruling R11), no longer rounding to whole multiples of the step with Snap on. Reason: snapping counts from the start, not a grid. Cost: none.
- **The Transform bar also shows while the wall tool draws**, with nothing selected (ruling R12). Reason: a tablet has no Shift, and with walls snapping to 15° whatever Snap (R5), Fine on the bar is the only way to a free wall angle while drawing. It sits beside the Add button, clear of the wall banner and its Done. Cost: one visibility condition.

Delivery
- **Published on GitHub Pages** (owner, 2026-11-28): `https://baseq.github.io/light-studio/`, deployed from `main` by a workflow (typecheck, lint, unit tests, build) under the `/light-studio/` path; no licence for now; pushes only with the owner's OK. Reason: the owner and friends use it on their own devices, over HTTPS, so it installs and works offline. Cost if wrong: none.
- **A start-up loader** shows until the scene has opened (owner, 2026-11-28). Reason: a blank page on a slow start looked broken. Cost if wrong: none.
