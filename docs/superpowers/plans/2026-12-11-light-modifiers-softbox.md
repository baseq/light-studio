# Light Modifiers: the Soft Box Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A soft box becomes a modifier fitted to a lamp (a new Monolight, or a Fresnel), with its own settings, driving the light's output, face, spread and PCSS soft shadow in the renderer, meter, bounce pass and plan alike.

**Architecture:** A pure physics module (`src/core/light/modifiers/softbox.ts`) and one shared emitter description (`src/core/light/emitter.ts`) are the single source every consumer reads. The scene gains version 10 (`panel` and `mono` light types, `light.modifier`). The renderer draws a soft-boxed lamp as a `RectAreaLight` with an angular-mask shader patch plus a hidden shadow proxy spot filtered by a PCSS shader patch.

**Tech Stack:** TypeScript, zod, React 19, @react-three/fiber 9, three.js 0.187, Vitest (+ @react-three/test-renderer), Playwright.

**Spec:** `docs/superpowers/specs/2026-12-11-light-modifiers-softbox-design.md`

## Global Constraints

- Scene version 10; migration 9 → 10 only; a converted scene's lux at each light's target within 0.1 stop of version 9.
- Soft box fields, ranges and defaults exactly as the spec's table (centimetres; 0–1 ratios; `gridDeg` ∈ {20, 30, 40, 50}; `showBody` false for converted boxes).
- Only `mono` and `spot` lights may hold a modifier; at most one.
- Diffusion at strength 1: inner baffle −½ stop, front −1 stop; loss linear in stops with strength.
- Uniformity `u` = 1 exactly with both diffusion layers on at strength 1, whatever the interior.
- A lamp's position is the centre of the box's front face while a box is fitted.
- `MAX_SHADOW_CASTERS` stays 4; PCSS sample counts per quality tier.
- No effect without a physical cause; every constant named, sourced in a comment, unit-tested.
- Renderer, meter, bounce pass and plan read the same functions (`emitterOf`, `softboxProfile`); no local copies.
- Repo is LF: write files with LF line endings and check `git diff --stat` after each commit.
- Test runs: unit `npx vitest run <files>`; `npm run typecheck`; `npm run e2e:changed` per change, `npm run e2e:quick` before each commit, full `npm run e2e` once at the end of each task. Never two Playwright processes at once.

## Review Focus

- Removing a base modifier while a shot overrides it: the shot's `modifier` override goes too (else the scene fails validation on load). Pinned in Task 8.
- Keep aspect at a range edge (90×180 locked, width dragged to 200): both sides clamp with the ratio kept (height 200, width 100), never one side alone. Pinned in Task 1.
- Distance to subject shorter than the box (aimed lamp dragged to 0): clamped to `MIN_SUBJECT_DISTANCE_M` = 0.3 m from the face, lamp still aimed. Pinned in Task 8.
- A Fresnel's cone and edge after a box is removed: exactly the values it had before the box was added. Pinned in Task 8.
- A version-9 shot override of an old soft box's `width`, `height` or `intensity`: becomes a `modifier` override / a divided intensity, and the shot still meters within 0.1 stop. Pinned in Task 2.

---

### Task 1: The soft box model (pure)

**Files:**
- Create: `src/core/light/modifiers/softbox.ts`, `src/core/light/modifiers/index.ts`
- Test: `src/core/light/modifiers/softbox.test.ts`

**Interfaces:**
- Produces (softbox.ts):
  - `SOFTBOX_SHAPES = ['rectangle','square','octagon','strip','parabolic'] as const`, `GRID_DEGS = [20,30,40,50] as const`
  - `SoftboxSchema` (zod; spec table incl. `showBody`), `type Softbox = z.infer<typeof SoftboxSchema>`
  - `INTERIOR_EFFICIENCY: { silver: 0.9; white: 0.8 }`
  - `SOFTBOX_DEFAULTS: Softbox` (rectangle 90×120×45, both diffusion on, strength 1, silver 0.9, no grid, grid 40, spill 1, roll 0, keepAspect false, showBody true, enabled true)
  - `softboxDefaultsFor(shape): Softbox` (square 90×90, strip 30×120, octagon 120×120, parabolic 120×120 depth 90; others from defaults)
  - `resizeSoftbox(box, change: { widthCm?: number; heightCm?: number }): Softbox` (applies keepAspect / square lock, clamps 20–200 keeping ratio)
  - `softboxOutputFactor(box): number` — share of lamp lumens leaving the front (0, 1]
  - `softboxUniformity(box): number` — (0, 1]
  - `softboxFace(box): { widthM: number; heightM: number; rollRad: number }` — effective emitting rectangle (shape area, aspect kept, scaled by √u)
  - `softboxProfile(cosTheta: number, box): number` — luminance at θ relative to on-axis (on-axis = 1)
  - `softboxGridShare(box): number` — share of the post-diffusion cosine flux the profile keeps (1 without grid)
  - `apparentSizeDeg(box, distanceM: number): number` — `2·atan(max(faceW, faceH)/2/distance)` in degrees
- Produces (index.ts): `ModifierSchema = z.discriminatedUnion('kind', [SoftboxSchema])`, `type Modifier`, `MODIFIER_KINDS`, `MODIFIER_LABELS: Record<Modifier['kind'], string>` (`softbox: 'Soft box'`), `defaultModifier(kind): Modifier`.

- [ ] **Step 1: Write the failing tests** in `softbox.test.ts`:

```ts
it('defaults match the spec table', () => expect(SOFTBOX_DEFAULTS).toMatchObject({ shape: 'rectangle', widthCm: 90, heightCm: 120, depthCm: 45, diffusionStrength: 1, interior: 'silver', reflectiveEfficiency: 0.9, grid: false, gridDeg: 40, spillControl: 1, rollDeg: 0, showBody: true }))
it('shape defaults', () => { expect(softboxDefaultsFor('strip')).toMatchObject({ widthCm: 30, heightCm: 120 }); expect(softboxDefaultsFor('parabolic')).toMatchObject({ widthCm: 120, heightCm: 120, depthCm: 90 }) })
it('schema rejects out-of-range sizes and grid angles', () => { expect(SoftboxSchema.safeParse({ ...SOFTBOX_DEFAULTS, widthCm: 19 }).success).toBe(false); expect(SoftboxSchema.safeParse({ ...SOFTBOX_DEFAULTS, gridDeg: 35 }).success).toBe(false) })
it('keep aspect clamps both sides with the ratio kept', () => expect(resizeSoftbox({ ...SOFTBOX_DEFAULTS, widthCm: 90, heightCm: 180, keepAspect: true }, { widthCm: 200 })).toMatchObject({ widthCm: 100, heightCm: 200 }))
it('square keeps width = height', () => expect(resizeSoftbox(softboxDefaultsFor('square'), { heightCm: 60 })).toMatchObject({ widthCm: 60, heightCm: 60 }))
it('diffusion at full strength costs 1.5 stops', () => { const bare = { ...SOFTBOX_DEFAULTS, frontDiffusion: false, innerDiffusion: false }; expect(softboxOutputFactor(bare) / softboxOutputFactor(SOFTBOX_DEFAULTS)).toBeCloseTo(2 ** 1.5, 9) })
it('half strength costs half the stops', () => { const half = { ...SOFTBOX_DEFAULTS, diffusionStrength: 0.5 }; const bare = { ...SOFTBOX_DEFAULTS, frontDiffusion: false, innerDiffusion: false }; expect(softboxOutputFactor(bare) / softboxOutputFactor(half)).toBeCloseTo(2 ** 0.75, 9) })
it('higher efficiency and shallower boxes give more light', () => { expect(softboxOutputFactor({ ...SOFTBOX_DEFAULTS, reflectiveEfficiency: 0.95 })).toBeGreaterThan(softboxOutputFactor(SOFTBOX_DEFAULTS)); expect(softboxOutputFactor({ ...SOFTBOX_DEFAULTS, depthCm: 20 })).toBeGreaterThan(softboxOutputFactor({ ...SOFTBOX_DEFAULTS, depthCm: 80 })) })
it('output factor is in (0, 1] everywhere', /* sweep shapes, sizes 20/200, depth 10/100, efficiency 0/1, all toggles */)
it('uniformity is 1 at full diffusion for both interiors', () => { expect(softboxUniformity(SOFTBOX_DEFAULTS)).toBe(1); expect(softboxUniformity({ ...SOFTBOX_DEFAULTS, interior: 'white', reflectiveEfficiency: 0.8 })).toBe(1) })
it('less diffusion is less uniform, silver more so', () => { const p = { ...SOFTBOX_DEFAULTS, diffusionStrength: 0.3 }; expect(softboxUniformity(p)).toBeLessThan(1); expect(softboxUniformity(p)).toBeLessThan(softboxUniformity({ ...p, interior: 'white' })) })
it('face areas by shape', () => { expect(area(softboxFace(SOFTBOX_DEFAULTS))).toBeCloseTo(1.08, 9); const o = softboxDefaultsFor('octagon'); expect(area(softboxFace(o))).toBeCloseTo(2 * (Math.SQRT2 - 1) * 1.2 * 1.2, 6); const p = softboxDefaultsFor('parabolic'); expect(area(softboxFace(p))).toBeCloseTo((Math.PI / 4) * 1.44, 6) })
it('face keeps the aspect and shrinks by √u', /* w/h ratio == widthCm/heightCm; with u<1, area == shapeArea * u */)
it('profile without grid is Lambertian', () => [1, 0.8, 0.3, 0].forEach((c) => expect(softboxProfile(c, SOFTBOX_DEFAULTS)).toBeCloseTo(c, 9)))
it('a 40° grid with full spill control cuts beyond its edge', () => { const g = { ...SOFTBOX_DEFAULTS, grid: true, gridDeg: 40 as const }; expect(softboxProfile(1, g)).toBe(1); expect(softboxProfile(Math.cos((30 * Math.PI) / 180), g)).toBe(0) })
it('spill control 0 leaves the Lambertian spill', () => { const g = { ...SOFTBOX_DEFAULTS, grid: true, spillControl: 0 }; expect(softboxProfile(0.5, g)).toBeCloseTo(0.5, 9) })
it('grid share equals the integral of the profile over the hemisphere / π', /* numeric 2000-step integral of profile·sinθ·2π vs π·share, within 1e-3 */)
it('grid lowers the output factor by its share and not the on-axis', () => { const g = { ...SOFTBOX_DEFAULTS, grid: true }; expect(softboxOutputFactor(g) / softboxOutputFactor(SOFTBOX_DEFAULTS)).toBeCloseTo(softboxGridShare(g), 9) })
it('parabolic without front diffusion is narrower than Lambertian', () => { const p = { ...softboxDefaultsFor('parabolic'), frontDiffusion: false }; expect(softboxProfile(0.7, p)).toBeLessThan(0.7) })
it('apparent size falls with distance', () => { expect(apparentSizeDeg(SOFTBOX_DEFAULTS, 1.5)).toBeCloseTo(2 * Math.atan(0.6 / 1.5) * (180 / Math.PI), 6); expect(apparentSizeDeg(SOFTBOX_DEFAULTS, 3)).toBeLessThan(apparentSizeDeg(SOFTBOX_DEFAULTS, 1.5)) })
```

- [ ] **Step 2: Run** `npx vitest run src/core/light/modifiers` — expected: FAIL (module not found).

- [ ] **Step 3: Implement `softbox.ts` and `index.ts`.** The interior function (`reflectiveEfficiency`, depth ÷ opening → share reaching the front) and the uniformity function (diffusion strength, layers, interior) are the implementer's, each a named function with its source and constants in a comment; they must satisfy the tests above. Grid: a cut-off at `gridDeg/2` with a soft edge of `GRID_EDGE_DEG` (sourced from typical cell aspect) and `(1 − spillControl)` of the Lambertian outside. Parabolic without front diffusion: `cos^n θ` with `n` set so the half-luminance angle is `atan((width/2)/depth)`.

- [ ] **Step 4: Run** `npx vitest run src/core/light/modifiers` — expected: PASS. `npm run typecheck` — expected: no errors.

- [ ] **Step 5: Commit** `feat(light): the soft box model — output, face, profile, grid share, apparent size`.

---

### Task 2: Scene version 10 — light types, modifier field, migration, presets

**Files:**
- Modify: `src/core/schema/types.ts` (`LightTypeSchema`, `LightNodeSchema`, override keys, `SCENE_VERSION`), `src/core/schema/parse.ts` (migration 9), `src/core/schema/factory.ts` (`createLight`), `src/core/light/presets.ts`, `src/core/light/photometry.ts` (`shadowCasterIds`: `'panel'`)
- Modify (rename `'softbox'` light type → `'panel'`, and treat `'mono'` as `'spot'` until Task 3): `src/core/light/bounce.ts`, `src/core/light/meter.ts`, `src/engine/LightObject.tsx`, `src/ui/LightSection.tsx`, `src/ui/plan/PlanOverlay.tsx`, `src/ui/stage/stageRings.ts`
- Test: `src/core/schema/parse.test.ts`, `src/core/schema/factory.test.ts`, `src/core/light/presets.test.ts`, existing tests renamed

**Interfaces:**
- Consumes: `ModifierSchema`, `SOFTBOX_DEFAULTS`, `softboxOutputFactor` (Task 1).
- Produces:
  - `LightTypeSchema = z.enum(['sun','spot','point','panel','mono'])`; `LightNode.modifier: Modifier | null`
  - `MODIFIER_LAMPS: readonly LightType[] = ['mono','spot']` (types.ts), enforced by a `superRefine` on light nodes and on overrides (`parse.ts` override check)
  - `'modifier'` in `LIGHT_ONLY_OVERRIDE_KEYS` and `OVERRIDABLE_KEYS`; `NodeOverrideSchema.modifier: ModifierSchema.nullable().optional()`
  - `MONO_DEFAULTS = { coneDeg: 55, penumbra: 0.4, intensity: 20000, colorKelvin: 5600 }` (presets.ts; a typical 300 W-class COB with a 55° standard reflector)
  - Presets: `monolight` ("Monolight", `mono`, `MONO_DEFAULTS`, `modifier: null`); `softbox` ("Large soft box", `mono`, `MONO_DEFAULTS` + `modifier: SOFTBOX_DEFAULTS`); `led-panel` (`panel`).
  - `createLight` gives `modifier: null`; `castShadow: lightType !== 'panel'`.

- [ ] **Step 1: Write the failing tests:**

```ts
// parse.test.ts
it('9 -> 10: a 0.9 x 1.2 soft box becomes a monolight with a hidden-body box of that size, same light out', () => {
  const v9 = sceneV9With({ id: 'S', lightType: 'softbox', width: 0.9, height: 1.2, intensity: 15000, castShadow: false })
  const r = parseScene(JSON.stringify(v9)); expect(r.ok).toBe(true)
  const n = r.doc.nodes.S
  expect(n).toMatchObject({ lightType: 'mono', castShadow: false, modifier: { kind: 'softbox', widthCm: 90, heightCm: 120, showBody: false } })
  expect(n.intensity * softboxOutputFactor(n.modifier)).toBeCloseTo(15000, 6)
})
it('9 -> 10: a 0.3 m soft box becomes a panel, unchanged', /* lightType 'panel', width/height/intensity equal, modifier null */)
it('9 -> 10: a 3 x 3 m soft box stays a panel (outside 20–200 cm)', /* lightType 'panel' */)
it('9 -> 10: every other light gets modifier null', /* spot, point, sun */)
it('9 -> 10: a shot override of a converted box width/height becomes a modifier override; intensity is divided', () => {
  /* base S as above; shot overrides S: { width: 1.5, intensity: 30000 } → overrides.S.modifier.widthCm === 150, heightCm === 120, no width key; overrides.S.intensity * factor ≈ 30000 */
})
it('rejects a modifier on a sun, point or panel', /* parse returns invalid with a message naming the light */)
it('rejects a shot override giving a panel a modifier', /* invalid */)
// factory.test.ts
it('createLight: modifier null; a panel does not cast', () => { expect(createLight('mono', 'M').modifier).toBeNull(); expect(createLight('panel', 'P').castShadow).toBe(false) })
// presets.test.ts
it('Large soft box is a monolight with the default soft box; Monolight is bare', /* lightType 'mono'; modifier equals SOFTBOX_DEFAULTS / null; MONO_DEFAULTS applied */)
```

- [ ] **Step 2: Run** `npx vitest run src/core/schema src/core/light/presets.test.ts` — expected: FAIL.

- [ ] **Step 3: Implement** the schema, migration 9 (base nodes and every shot's overrides; threshold `max(width,height) >= 0.6` and both sides within 0.2–2.0 m → convert, else `panel`; the factor is `softboxOutputFactor` of the converted box), factory, presets, and the mechanical rename. Where code branches on `'spot'` for beam behaviour, a `mono` without an enabled modifier behaves as `'spot'` (one helper `beamType(light): 'spot' | 'panel' | 'point' | 'sun'` in `src/core/light/presets.ts`, replaced by `emitterOf` in Task 3).

- [ ] **Step 4: Run** `npx vitest run` (whole unit suite) and `npm run typecheck` — expected: PASS / no errors. `npm run e2e:changed` — expected: PASS.

- [ ] **Step 5: Commit** `feat(schema): scene version 10 — panel and monolight lamps, a modifier on a lamp, soft boxes converted`. Full `npm run e2e` at the end of the task.

---

### Task 3: One emitter description for every consumer; meter and bounce read it

**Files:**
- Create: `src/core/light/emitter.ts`; Test: `src/core/light/emitter.test.ts`
- Modify: `src/core/light/bounce.ts` (`BounceLight` gains `modifier: Modifier | null`; flux, direction weight and frame coverage via `emitterOf`), `src/core/light/meter.ts` (`meterLux` via `emitterOf`), `src/engine/bounceInput.ts` (passes `modifier`), `src/core/light/presets.ts` (drop `beamType`)
- Test: `src/core/light/meter.test.ts`, `src/core/light/bounce.test.ts`

**Interfaces:**
- Consumes: Task 1 functions; `LightNode` (Task 2).
- Produces:
  - `type AreaEmitter = Extract<Emitter, { kind: 'area' }>` (exported)
  - `type Emitter = { kind: 'sun'; lux: number } | { kind: 'point'; candela: number } | { kind: 'spot'; candela: number; coneDeg: number; penumbra: number } | { kind: 'area'; widthM: number; heightM: number; rollRad: number; nits: number; box: Softbox | null; sourceSizeM: number }`
  - `emitterOf(light: Pick<LightNode,'lightType'|'intensity'|'coneDeg'|'penumbra'|'width'|'height'|'modifier'>): Emitter` — sun → sun; point → point; spot or mono without an enabled modifier → spot; panel → area (box null, nits `softboxNits`); spot/mono with an enabled soft box → area with `softboxFace`, `nits = intensity × softboxOutputFactor / (π·w·h)` divided by `softboxGridShare` (so on-axis luminance is the grid-free one), `sourceSizeM = max(w, h)`.
  - `areaLuxOnAxis(e: Extract<Emitter,{kind:'area'}>, distanceM: number): number` (the four-quarter formula now in meter.ts, moved here)
  - `areaIntensityToward(e, cosTheta): number` — `nits·w·h·cosθ` × (`softboxProfile(cosθ, box) / cosθ` when `box`)

- [ ] **Step 1: Write the failing tests:**

```ts
// emitter.test.ts
it('a bare monolight is a spot of its cone', () => expect(emitterOf({ ...createLight('mono','M'), ...MONO_DEFAULTS })).toMatchObject({ kind: 'spot', coneDeg: 55 }))
it('a turned-off box leaves the lamp bare', /* modifier enabled false → kind 'spot' */)
it('a soft-boxed lamp is an area of the face with the box\'s light out', () => {
  const l = { ...createLight('mono','M'), intensity: 20000, modifier: SOFTBOX_DEFAULTS }
  const e = emitterOf(l) as AreaEmitter
  expect(e.widthM * e.heightM).toBeCloseTo(1.08, 9)
  expect(Math.PI * e.nits * e.widthM * e.heightM).toBeCloseTo(20000 * softboxOutputFactor(SOFTBOX_DEFAULTS), 6)
})
it('a grid keeps the on-axis luminance', () => { const base = emitterOf(boxed()); const gridded = emitterOf(boxed({ grid: true })); expect(gridded.nits).toBeCloseTo(base.nits, 9) })
it('a panel is an area of its width and height', /* nits == softboxNits(intensity, w, h), box null */)
// meter.test.ts
it('a soft-boxed lamp meters its face on axis', () => expect(meterLux(boxedBounceLight, onAxis(1.5))).toBeCloseTo(areaLuxOnAxis(emitterOf(boxed()), 1.5), 6))
it('a converted v9 soft box meters within 0.1 stop of v9', /* v9 meterLux (panel of same size and lumens) vs v10 boxed → |log2 ratio| < 0.1 */)
it('off the grid\'s cut-off a gridded box meters (1 - spill) of the spill', /* point at 35° off axis, spill 1 → 0 lux */)
// bounce.test.ts
it('a soft-boxed lamp is a source of its light out', /* lumensOf(boxed) == intensity × outputFactor */)
it('frames cover a gridded box by its profile', /* frame at 40° off axis behind a 20° grid gets no share */)
```

- [ ] **Step 2: Run** `npx vitest run src/core/light` — expected: FAIL.
- [ ] **Step 3: Implement** `emitter.ts`; switch `meter.ts` and `bounce.ts` to it (no `lightType` branching for beam shape left in either), and `bounceInput.ts` to pass `modifier`.
- [ ] **Step 4: Run** `npx vitest run src/core/light src/engine` and `npm run typecheck` — expected: PASS. `npm run e2e:changed` — expected: PASS (cameraExposure, lights, m3-acceptance meter readings unchanged).
- [ ] **Step 5: Commit** `feat(light): one emitter description; meter and bounce read a soft box through it`.

---

### Task 4: Render a soft-boxed lamp — area light, shadow proxy, body

**Files:**
- Modify: `src/engine/LightObject.tsx` (render by `emitterOf`; `Softbox` component → `AreaEmitter`; new `BoxedLamp`), `src/core/light/photometry.ts` (`shadowCasterIds` counts a boxed lamp when `castShadow`)
- Create: `src/engine/SoftboxBody.tsx`; `src/core/light/modifiers/softboxProxy.ts` (pure: proxy placement)
- Test: `src/engine/LightObject.test.tsx`, `src/core/light/modifiers/softboxProxy.test.ts`

**Interfaces:**
- Consumes: `emitterOf` (Task 3), `FRAME_SPOT_SHARE` (bounce.ts).
- Produces:
  - `softboxProxy(e: AreaEmitter): { offsetBehindM: number; coneDeg: number; candela: number; share: number }` — the hidden shadow spot, `share = FRAME_SPOT_SHARE`, cone covering the face's beam, placed behind the face along +Z (local), `candela` carrying `share` of the face's flux; the area light keeps `1 − share`.
  - `<SoftboxBody box={Softbox} />` — shape outline (rectangle/square/strip rectangles; octagon; parabolic 16-gon) extruded `depthCm` behind the face (+Z local), black `MeshStandardMaterial` sides, front face `MeshBasicMaterial` at the face's luminance with a radial hot spot from `softboxUniformity`; `castShadow=false`, `receiveShadow=false`, on the Lit layer, excluded from metering (`EDITOR_ONLY` metering flag pattern), raycast to the lamp; rendered only when `box.showBody`.
  - The `RectAreaLight` is rotated by `rollRad` about the lamp's -Z.

- [ ] **Step 1: Write the failing tests** (`LightObject.test.tsx` pattern: `load(type, patch)`, `lightsOf()`):

```ts
it('a soft-boxed monolight renders a rect area light of the face, rolled', /* RectAreaLight width/height == emitterOf face; rotation.z == rollRad; intensity == nits × (1 - FRAME_SPOT_SHARE) */)
it('a casting soft-boxed lamp also has a hidden shadow spot behind the face', /* one SpotLight with castShadow, position.z > 0 local, intensity == softboxProxy().candela */)
it('a soft-boxed lamp that does not cast has no proxy and the area light carries all the flux', /* intensity == nits */)
it('turning the box off renders the bare lamp as a spot of its cone', /* SpotLight angle == 55°/2 */)
it('the body is drawn when showBody, and not otherwise', /* mesh named 'softbox-body' present/absent */)
it('a panel still renders a rect area light and never casts', /* unchanged behaviour */)
// softboxProxy.test.ts
it('the proxy cone covers the face from behind', /* tan(cone/2) × offset >= max(w,h)/2 */)
it('proxy + area light flux equals the face flux', /* candela×Ω(cone) + (1-share)×π·nits·A == π·nits·A within 1e-6 */)
```

- [ ] **Step 2: Run** `npx vitest run src/engine/LightObject.test.tsx src/core/light/modifiers` — expected: FAIL.
- [ ] **Step 3: Implement.** The proxy spot uses the existing shadow-map size (`useShadowMapSize`) and plain PCF until Task 6.
- [ ] **Step 4: Run** `npx vitest run src/engine src/core` and `npm run typecheck` — expected: PASS; `npm run e2e:changed` — expected: PASS.
- [ ] **Step 5: Commit** `feat(engine): a soft-boxed lamp renders its face, a shadow proxy and its body`.

---

### Task 5: The grid's angular mask in the area-light shader

**Files:**
- Create: `src/engine/areaLightMask.ts`
- Modify: `src/engine/LightObject.tsx` (register each area light's mask), `src/engine/BounceLights.tsx` (bounce/frame area lights register "no mask")
- Test: `e2e/softbox.spec.ts` (new), `src/engine/areaLightMask.test.ts`

**Interfaces:**
- Consumes: `softboxProfile`, `Softbox` (Task 1).
- Produces:
  - `installAreaLightMask(): void` — once; replaces three.js's `ShaderChunk.lights_fragment_begin` rect-area loop body so each rect light's direct term is multiplied by a mask from per-light uniform arrays `rectAreaMask[i] = vec4(cosCut, cosEdge, spill, profileExponent)`; with `cosCut = -1` (no mask) the factor is exactly 1.
  - `setAreaLightMask(light: THREE.RectAreaLight, mask: { cosCut: number; cosEdge: number; spill: number; exponent: number } | null): void` and `maskOf(box: Softbox | null)` (pure, from `softboxProfile`'s constants) — the shader evaluates the same formula as `softboxProfile`.
  - The uniform array is filled in renderer order each frame the light set changes (hook on `onBeforeRender` of the scene).

- [ ] **Step 1: Write the failing tests:**

```ts
// areaLightMask.test.ts
it('maskOf(null) and a box without grid pass everything', () => expect(maskOf(null).cosCut).toBe(-1))
it('maskOf a 40° grid cuts at 20°', () => expect(maskOf({ ...SOFTBOX_DEFAULTS, grid: true }).cosCut).toBeCloseTo(Math.cos((20 * Math.PI) / 180), 9))
it('the patched chunk compiles into MeshStandardMaterial', /* installAreaLightMask(); ShaderChunk.lights_fragment_begin includes 'rectAreaMask' */)
```
```ts
// e2e/softbox.spec.ts (desktop project; helpers freshNewLayout, holdAt, pickOnAddRing, luminanceAtWorld, settled)
test('a 20° grid darkens the floor outside its cut-off by the spill setting', async ({ page }) => {
  // Large soft box 2 m up aimed straight down at a grey floor; measure luminanceAtWorld at the axis and at 30° off axis
  // grid off: off/on-axis ratio ≈ cos^4-ish Lambertian (record); grid on 20°, spill 100%: off-axis < 0.02 × on-axis; spill 0%: equals grid-off within 5%
})
```

- [ ] **Step 2: Run** `npx vitest run src/engine/areaLightMask.test.ts` and `npx playwright test e2e/softbox.spec.ts --project=desktop` — expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same commands — expected: PASS; `npm run e2e:changed` — expected: PASS.
- [ ] **Step 5: Commit** `feat(engine): a soft box's grid cuts its light in the shader, as the meter does`.

---

### Task 6: PCSS soft shadows sized by the source

**Files:**
- Create: `src/engine/pcss.ts`; `src/core/light/penumbra.ts`
- Modify: `src/core/view/quality.ts` (tier fields), `src/engine/LightObject.tsx` (proxy registers `sourceSizeM`), `src/engine/BounceLights.tsx` and `src/core/light/bounce.ts` (frame proxies register the frame size; `FRAME_SHADOW_RADIUS` removed), `docs/known-limitations.md`
- Test: `src/core/light/penumbra.test.ts`, `src/core/view/quality.test.ts`, `e2e/softbox.spec.ts`

**Interfaces:**
- Produces:
  - `penumbraWidth(sourceSizeM: number, dBlockerM: number, dReceiverM: number): number` — `sourceSize × (dReceiver − dBlocker) / dBlocker`, 0 when `dReceiver <= dBlocker` (penumbra.ts; the shader implements the same formula, commented as such)
  - `QUALITY_TIERS[tier].pcss: { blockerSamples: number; filterSamples: number; maxPenumbraTexels: number }` — high 16/32/48, medium 12/24/32, low 8/16/20 (starting values; the implementer may lower them to hold the iPad frame budget, and records the final values here)
  - `installPcss(): void` — once; patches `ShaderChunk.shadowmap_pars_fragment` so a spot shadow whose light has a source size uses blocker search + filtered PCF over the penumbra; others unchanged.
  - `setShadowSource(light: THREE.SpotLight, sourceSizeM: number | null, faceOffsetM: number): void` — distances measured from the face plane (`faceOffsetM` ahead of the proxy).

- [ ] **Step 1: Write the failing tests:**

```ts
// penumbra.test.ts
it('a 1 m source, blocker at 1 m, floor at 2 m: 1 m penumbra', () => expect(penumbraWidth(1, 1, 2)).toBe(1))
it('contact is sharp', () => expect(penumbraWidth(1, 2, 2)).toBe(0))
it('bigger or closer source, softer', () => { expect(penumbraWidth(1.2, 1, 2)).toBeGreaterThan(penumbraWidth(0.6, 1, 2)); expect(penumbraWidth(1, 0.5, 1.5)).toBeGreaterThan(penumbraWidth(1, 1, 2)) })
// quality.test.ts
it('PCSS samples fall from high to low', /* high >= medium >= low for each field */)
```
```ts
// e2e/softbox.spec.ts
test('a bigger or closer soft box softens a shadow; less diffusion hardens it; contact stays sharp', async ({ page }) => {
  // a 1.8 m cylinder on a grey floor, Large soft box at 2 m aimed at it, casting; measure the shadow edge's 10–90% width along a floor line
  // 60×60 → 180×180: width grows by > 1.5×; move from 3 m to 1.5 m: grows; diffusion strength 0: shrinks; at the cylinder's foot the width < 0.03 m
})
test('a diffusion frame\'s shadow softens with its size (no 4° cap)', /* 4×4 ft vs 12×12 ft frame: wider edge */)
```

- [ ] **Step 2: Run** `npx vitest run src/core/light/penumbra.test.ts src/core/view` and `npx playwright test e2e/softbox.spec.ts --project=desktop` — expected: FAIL.
- [ ] **Step 3: Implement**; add to `docs/known-limitations.md`: "PCSS penumbra is clamped to the tier's `maxPenumbraTexels`" and "the shadow proxy carries `FRAME_SPOT_SHARE` of a soft box's light: shadows keep `1 − share` of the light (as for frames)".
- [ ] **Step 4: Run** the same, plus `npm run e2e:quick` — expected: PASS; check frame time on the `ipad-webkit` project's smoke test is not worse than main by more than 10% (`npm run e2e:slowest` shows the timings).
- [ ] **Step 5: Commit** `feat(engine): PCSS soft shadows sized by the source, for soft boxes and diffusion frames`. Full `npm run e2e`.

---

### Task 7: The plan shows the box and a grid's beam

**Files:**
- Modify: `src/engine/plan/planScene.ts` (light symbol gains `box: { widthM: number; rollRad: number; gridDeg: number | null } | null` from `emitterOf`), `src/ui/plan/PlanOverlay.tsx`
- Test: `src/ui/plan/PlanOverlay.test.tsx`, `src/engine/plan/planScene.test.ts`

**Interfaces:**
- Consumes: `emitterOf` (Task 3).
- Produces: a soft-boxed lamp's symbol draws the box face as a line `widthM × cos(roll)`-long (`data-testid="box-<id>"`) across its aim in front of the lamp dot; its beam is the soft-box half disc (180°), or a wedge of `gridDeg` with the label `"<gridDeg>° grid"` when a grid is on.

- [ ] **Step 1: Write the failing tests:**

```ts
it('a soft-boxed lamp draws its box face across its aim', /* box-<id> present, length == 0.9 m / metresPerPixel */)
it('a gridded box draws a wedge of the grid angle, labelled', /* label '40° grid'; wedge angle 40 */)
it('a bare monolight draws a spot wedge of its cone', /* '55° beam' */)
```
- [ ] **Step 2: Run** `npx vitest run src/ui/plan src/engine/plan` — expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same and `npm run e2e:changed` (planLabels, plan specs) — expected: PASS.
- [ ] **Step 5: Commit** `feat(plan): a lamp's soft box and its grid in the plan`.

---

### Task 8: Modifier settings — add, turn off, replace, reset, remove, and the soft box's groups

**Files:**
- Create: `src/ui/ModifierSection.tsx`, `src/ui/SoftboxSettings.tsx`, `src/core/scene/lampPosition.ts`
- Modify: `src/ui/actions.ts` (modifier actions), `src/ui/LightSection.tsx` (mount `ModifierSection` for `MODIFIER_LAMPS`; hide Cone angle / Edge softness while a box is on; drop the soft box note for `mono`, keep "Panels do not cast shadows" for `panel`), `src/core/scene/edit.ts` (removing a base modifier drops shot `modifier` overrides)
- Test: `src/ui/ModifierSection.test.tsx`, `src/ui/SoftboxSettings.test.tsx`, `src/core/scene/lampPosition.test.ts`, `src/ui/addLight.test.ts`

**Interfaces:**
- Consumes: Task 1 (`resizeSoftbox`, `softboxDefaultsFor`, `INTERIOR_EFFICIENCY`, `apparentSizeDeg`, `softboxOutputFactor`), `defaultModifier`, `MODIFIER_LABELS`, `updateNode`, the delete-with-Undo pattern (`src/ui/actions.ts:326`).
- Produces:
  - Actions (each one undo step): `addModifier(lightId, kind)`, `replaceModifier(lightId, kind)`, `resetModifier(lightId)` (to `softboxDefaultsFor(current.shape)` keeping `showBody`), `removeModifier(lightId)` (says "Removed the soft box from <name>" with Undo), `setModifier(lightId, patch: Partial<Softbox>)`.
  - `lampPosition.ts`: `MIN_SUBJECT_DISTANCE_M = 0.3`; `distanceToTarget(node): number | null`; `moveToDistance(node, metres): Transform` (along target→lamp, clamped ≥ 0.3); `tiltAboutTarget(node, deg): Transform` (aimed: orbit vertically about the target at the same distance, elevation −90…+90; free: pitch the lamp); both keep the lamp aimed.
  - UI copy (accessible names): section "Modifier"; buttons "Add modifier", "Replace", "Reset to defaults", "Remove"; toggle "On"; groups "Shape", "Dimensions", "Diffusion", "Interior", "Light control", "Position"; segmented "Rectangle", "Square", "Octagonal", "Strip", "Parabolic"; sliders "Width (cm)", "Height (cm)", "Depth (cm)", "Diffusion strength", "Reflective efficiency", "Spill control", "Distance to subject", "Rotation", "Tilt"; toggles "Keep aspect ratio", "Front diffusion", "Inner diffusion", "Honeycomb grid", "Show box in picture"; segmented "Silver", "White", "20°", "30°", "40°", "50°" (grid angles disabled without a grid); read-outs "Light leaving the box" (`"<lm> lm · −<stops> stops"`) and "Apparent size at subject" (`"<deg>°"`).

- [ ] **Step 1: Write the failing tests:**

```ts
// ModifierSection.test.tsx
it('a monolight offers Add modifier; a panel, a bulb and a sun show no Modifier section', ...)
it('Add modifier → Soft box fits the defaults in one undo step', /* modifier == SOFTBOX_DEFAULTS; undo → null */)
it('Remove says what it did and Undo brings the same box back', ...)
it('removing a base box drops shot overrides of it', /* shot with modifier override; remove; doc validates; override gone */)
it('Reset to defaults keeps the shape and showBody', ...)
it('a Fresnel keeps its cone and edge through add and remove', /* coneDeg 30 penumbra 0.2 before == after; hidden while on */)
// SoftboxSettings.test.tsx
it('groups appear in the spec order', /* Shape, Dimensions, Diffusion, Interior, Light control, Position */)
it('picking White sets reflective efficiency to 80%', ...)
it('grid angles are disabled without a grid', ...)
it('Keep aspect ratio at the edge clamps both sides', /* 90×180 locked, width → 200: 100×200 */)
it('read-outs: light leaving the box and apparent size', /* "lm" with stops from softboxOutputFactor; degrees from apparentSizeDeg at target distance */)
it('Distance to subject is disabled for a free lamp', ...)
// lampPosition.test.ts
it('moveToDistance keeps the aim and clamps at 0.3 m', ...)
it('tiltAboutTarget keeps the distance and the aim; ±90 clamps', ...)
```
- [ ] **Step 2: Run** `npx vitest run src/ui/ModifierSection.test.tsx src/ui/SoftboxSettings.test.tsx src/core/scene/lampPosition.test.ts` — expected: FAIL.
- [ ] **Step 3: Implement** with `SliderField` (live preview, one undo step per drag, as existing light sliders) and `Button` `variant="active"` for segmented choices; 44 px targets.
- [ ] **Step 4: Run** `npx vitest run src/ui src/core` and `npm run typecheck` — expected: PASS; `npm run e2e:changed` — expected: PASS.
- [ ] **Step 5: Commit** `feat(ui): a lamp's modifier — add, turn off, replace, reset, remove — and the soft box's settings`.

---

### Task 9: The Light ring adds a Monolight; docs and acceptance

**Files:**
- Modify: `src/ui/stage/stageRings.ts` (`LIGHT_ORDER = ['sun','moon','fresnel','monolight','softbox','led-panel','practical']`), `docs/superpowers/specs/2026-12-10-rings-add-only-design.md` (rule 1, Light list), `e2e/helpers.ts` (`ADD_RING_STAGE` adds `Monolight: 'light'`), `e2e/lights.spec.ts`, `e2e/m3-acceptance.spec.ts` and `e2e/m1-acceptance.spec.ts`, `e2e/cameraExposure.spec.ts`, `e2e/stages.spec.ts` (expectations for "Large soft box" now a monolight with a box)
- Test: `src/ui/stage/stageRings.test.ts`, `e2e/softbox.spec.ts`

- [ ] **Step 1: Write the failing tests:**

```ts
// stageRings.test.ts
it('the Light ring lists Monolight after Fresnel spot', /* labels order */)
```
```ts
// e2e/softbox.spec.ts
test('journey: add a Large soft box, set a strip with a 30° grid, reload, it is all still there and meters the same', async ({ page }) => { /* settings via the UI, Target reading before == after reload */ })
test('an old (version 9) scene with a soft box opens as a monolight with a box and the same Target reading', /* writeStoredScene a v9 fixture */)
```
- [ ] **Step 2: Run** `npx vitest run src/ui/stage` and `npx playwright test e2e/softbox.spec.ts --project=desktop` — expected: FAIL.
- [ ] **Step 3: Implement**; update the listed e2e specs where they name the old soft box type.
- [ ] **Step 4: Run** `npm run e2e:quick` — expected: PASS; then full `npm run e2e` — expected: PASS on all projects.
- [ ] **Step 5: Commit** `feat(stage): the Light ring adds a Monolight; soft box journey and old-scene acceptance`.
