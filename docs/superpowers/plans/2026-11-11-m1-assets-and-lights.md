# M1 Assets and Lights Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The user imports 3D models, lights the set with sun, spot, point and soft-box lights specified in physical units and colour temperature, adds an HDRI environment calibrated in lux, sees shadows, and judges the lighting with exposure, clay mode and reference spheres.

**Architecture:** The scene document moves to version 2 with three node kinds (prop, model, light), an asset table and an environment block; a migration upgrades version 1 scenes. Binary assets are stored once by content hash beside the scene files and loaded through a reference-counted engine cache. Photometric and colour maths live in `core/` as pure functions; the engine only maps document values onto three.js objects. The viewport gains a Layout view (fixed work light) and a Lit view (scene lights, environment, exposure).

**Tech Stack:** As M0, plus three.js loaders (GLTFLoader with Draco, Meshopt and KTX2 decoders served locally; the HDR and EXR loaders), `three-mesh-bvh`.

**Spec:** `docs/superpowers/specs/2026-11-11-scene-builder-design.md` (sections 7.2, 8, 10, 12a, 13 and 17 apply to M1). Builds on the M0 plan, `docs/superpowers/plans/2026-11-11-m0-skeleton.md`, whose Global Constraints still bind.

## Global Constraints

- Every M0 Global Constraint still applies: metres and radians in the document; layer import rules enforced by ESLint; quaternion rotations; one gesture is one history entry; editor state is not saved; WebGL2 only; no network requests after first load; touch-first with 44 by 44 CSS px targets; exact dependency pins; npm; commit trailer `Co-Authored-By: Claude <noreply@anthropic.com>`.
- Schema version is 2. Any change to the saved shape goes through a migration in `src/core/schema/parse.ts`; version 1 scenes must open.
- Edit functions in `src/core/scene/edit.ts` run on Immer drafts: no `structuredClone`; validate before the first write so a throw changes nothing.
- All photometric, colour-temperature and exposure maths is in `src/core/light/`, pure and unit-tested. The engine contains no formulas of its own.
- Units shown in the UI: sun in lux; spot, point and soft box in lumens; colour temperature in kelvin, 2000 to 10000; lengths in metres; angles in degrees.
- Every decoder and bundled asset is served from the app's own origin and precached by the service worker. No CDN.
- Continuous controls (sliders, colour) preview live and commit one history entry per drag, using the document store's `beginGesture` / `endGesture`.
- Do not copy three.js API usage from memory or from the original plan document: check the installed version's typings. Renderer lights are physically based by default in the installed version; there is no legacy-lights switch.
- E2E conventions from M0: `/?e2e` exposes `window.__lightStudioE2E`; helpers use `tap` on touch projects and `click` on desktop; exact-name locators; no fixed sleeps; assertions on stored content rather than transient status text.

## Review Focus

1. A file that is not a usable model (not GLB, truncated, a `.gltf` that refers to external files, over the size limit): a clear message, nothing added to the scene, no stored blob left behind. Test in Task 4.
2. A scene whose asset blob is missing from storage: the scene opens, the model shows as a labelled placeholder, saving keeps the reference, nothing is dropped. Test in Tasks 3 and 4.
3. Extreme light values (zero intensity, cone at its limits, soft box at minimum size, kelvin at both ends): the frame never goes black or NaN; out-of-range input is rejected with the previous value kept. Test in Tasks 2 and 6.
4. A fifth shadow-casting light: refused with a message; the scene keeps rendering. Test in Task 7.
5. WebGL context loss with a model and an HDRI loaded: both return after restore. Test in Task 8.

---

## File Structure

```
src/core/schema/types.ts            v2 schemas: prop, model, light nodes; assets; environment; overrides
src/core/schema/parse.ts            v1 -> v2 migration; asset and environment integrity rules
src/core/schema/factory.ts          createModel, createLight, default environment
src/core/scene/edit.ts              updateNode, addAsset, pruneAssets, setEnvironment
src/core/light/kelvin.ts            kelvinToLinearRgb
src/core/light/photometry.ts        lumens/candela/nits conversions, shadow-caster limit
src/core/light/exposure.ts          exposureFromEv, evForAverageLuminance
src/core/light/irradiance.ts        upIrradianceOfEquirect
src/core/light/presets.ts           light presets
src/storage/types.ts                AssetStorage; SceneSummary gains assetIds
src/storage/opfsAssets.ts           OPFS asset blobs
src/storage/idbAssets.ts            IndexedDB asset blobs
src/storage/memoryAssets.ts         in-memory blobs (no-storage mode)
src/storage/assetGc.ts              removeUnreferencedAssets
src/storage/index.ts                openStorage returns scenes + assets
src/engine/assets/assetCache.ts     reference-counted model and texture cache
src/engine/assets/loaders.ts        GLTF / HDR / EXR loader setup with local decoders
src/engine/assets/useModel.ts       hook: acquire, instance, release
src/engine/ModelMesh.tsx            model node view, placeholder when missing
src/engine/LightObject.tsx          light node view: the light and its pickable helper
src/engine/shadows.ts               shadow frustum fitting
src/engine/Environment.tsx          HDRI environment and background
src/engine/Exposure.tsx             applies exposure; metering for Auto
src/engine/clay.ts                  clay material swapping
src/engine/WorkLight.tsx            (existing) used only in Layout view
src/ui/importModel.ts               file -> hash -> store -> document
src/ui/LightSection.tsx             inspector section for lights
src/ui/SliderField.tsx              range input with gesture commit
src/ui/gestureInput.ts              shared begin/end gesture wiring (also used by the colour field)
src/ui/EnvironmentPanel.tsx         environment, exposure
src/ui/ViewControls.tsx             Layout/Lit, Clay toggles
src/ui/Toolbar.tsx, actions.ts, InspectorPanel.tsx   (existing, extended)
public/draco/*, public/basis/*      decoder files copied from the installed three package
public/hdri/*.hdr, public/hdri/manifest.json   bundled HDRIs with precomputed irradiance
ASSETS.md                           source and licence of every bundled asset
e2e/models.spec.ts, e2e/lights.spec.ts, e2e/environment.spec.ts
```

---

### Task 1: Scene document version 2

**Files:**
- Modify: `src/core/schema/types.ts`, `src/core/schema/parse.ts`, `src/core/schema/factory.ts`, `src/core/scene/edit.ts`, `src/core/scene/resolve.ts`
- Test: the existing `*.test.ts` beside each, extended
- Modify (call sites only, to keep the app compiling): `src/ui/actions.ts`, `src/ui/InspectorPanel.tsx`, `src/engine/SceneNodes.tsx`, `src/engine/PropMesh.tsx`

**Interfaces:**
- Produces:

```ts
export const SCENE_VERSION = 2;

type NodeBase = { id: string; name: string; parentId: string | null; transform: Transform; visible: boolean };
export type Surface = 'paint' | 'chrome' | 'grey18';
export type PropNode = NodeBase & { kind: 'prop'; shape: PropShape; color: string; surface: Surface;
                                    castShadow: boolean; receiveShadow: boolean };
export type ModelNode = NodeBase & { kind: 'model'; assetId: string; castShadow: boolean; receiveShadow: boolean };
export type LightType = 'sun' | 'spot' | 'point' | 'softbox';
export type ShadowMapSize = 512 | 1024 | 2048 | 4096;
export type LightNode = NodeBase & { kind: 'light'; lightType: LightType; enabled: boolean;
  colorKelvin: number;      // 2000..10000
  intensity: number;        // >= 0; lux for 'sun', lumens otherwise
  coneDeg: number;          // 2..160, full beam angle; used by 'spot'
  penumbra: number;         // 0..1; used by 'spot'
  width: number; height: number;   // 0.05..10 metres; used by 'softbox'
  castShadow: boolean; shadowMapSize: ShadowMapSize };
export type SceneNode = PropNode | ModelNode | LightNode;

export const OVERRIDABLE_KEYS = ['transform', 'visible', 'enabled', 'colorKelvin', 'intensity',
                                 'coneDeg', 'penumbra', 'width', 'height', 'castShadow'] as const;
export type NodeOverride = { transform?: Transform; visible?: boolean; enabled?: boolean; colorKelvin?: number;
  intensity?: number; coneDeg?: number; penumbra?: number; width?: number; height?: number; castShadow?: boolean };

export type AssetKind = 'model' | 'hdri';
export type AssetEntry = { id: string;             // sha-256 of the bytes, 64 lowercase hex characters
  kind: AssetKind; name: string; ext: 'glb' | 'hdr' | 'exr'; bytes: number;
  upIrradiance?: number };                          // hdri only: see Task 2
export type EnvironmentSource =
  | { kind: 'none' } | { kind: 'builtin'; name: string } | { kind: 'asset'; assetId: string };
export type Environment = { source: EnvironmentSource; illuminanceLux: number;   // >= 0
  rotationDeg: number; showBackground: boolean; exposureEv: number };            // -6..20
export type SceneDocument = { version: 2; metadata: ...; nodes; nodeOrder; shots; shotOrder;   // as M0
  assets: Record<string, AssetEntry>; environment: Environment };

// factory.ts
export const DEFAULT_ENVIRONMENT: Environment;   // source none, illuminanceLux 0, rotationDeg 0, showBackground true, exposureEv 8
export function createModel(assetId: string, name: string): ModelNode;                 // castShadow and receiveShadow true
export function createLight(lightType: LightType, name: string): LightNode;

// edit.ts
export function updateNode(doc: SceneDocument, shotId: string | null, id: string, patch: Record<string, unknown>): void;
export function addAsset(doc: SceneDocument, asset: AssetEntry): void;                 // no-op if the id is already present
export function pruneAssets(doc: SceneDocument): string[];                             // removes unreferenced entries, returns their ids
export function setEnvironment(doc: SceneDocument, patch: Partial<Environment>): void;
export function referencedAssetIds(doc: SceneDocument): string[];
```

- Every light field is always present; fields a light type does not use keep their defaults. `createLight` defaults: `enabled: true`, `colorKelvin: 5600`, `intensity: 1000` (`sun`: 100000), `coneDeg: 40`, `penumbra: 0.2`, `width: 1`, `height: 1`, `castShadow: true` (`softbox`: false), `shadowMapSize: 1024`, position `y = 2`, identity rotation. A light points along its local negative Z axis.
- `createProp` adds `surface: 'paint'`, `castShadow: true`, `receiveShadow: true`.
- `updateNode` replaces `setNodeProps`. For each key in `patch`: a key in `OVERRIDABLE_KEYS` is written to the shot's override when `shotId` is not null, otherwise to the base node; any other key is always written to the base node. It throws, before writing anything, when a key is not a field of that node's kind, when a key is `id`, `kind` or `parentId`, or when the resulting value fails that field's schema. `setTransform` and `setVisible` remain and delegate to it.
- Integrity rules added to `parseScene`: every `ModelNode.assetId` and every `environment.source.assetId` is an own key of `assets`, of the right kind; each asset's key equals its `id` and matches `/^[0-9a-f]{64}$/`; an override may contain a light-only key only for a light node.
- Migration 1 to 2: add `assets: {}` and `environment: DEFAULT_ENVIRONMENT`; add `surface: 'paint'`, `castShadow: true`, `receiveShadow: true` to every prop.
- `duplicateNode` copies model and light nodes; a duplicated model shares its `assetId`. `removeNode` leaves `assets` untouched (undo must restore the node).
- `resolve.ts`: the compile-time check that override keys are node keys must hold against the union of all node kinds' keys.
- Call sites: `setNodeProps` callers switch to `updateNode(d, activeShot(), id, patch)`; engine code that assumes every node is a prop narrows on `kind` and renders nothing for other kinds until Tasks 4 and 6.

- [ ] **Step 1: Write the failing tests.**

```ts
// parse.test.ts
it('migrates a version 1 scene', () => {
  const v1 = { version: 1, metadata: { title: 'T', author: '', created: 1, modified: 1 },
    nodes: { p: { id: 'p', kind: 'prop', name: 'Box', parentId: null, transform: IDENTITY_TRANSFORM,
                  visible: true, shape: 'box', color: '#b8b8b8' } },
    nodeOrder: ['p'], shots: {}, shotOrder: [] };
  const r = parseScene(JSON.stringify(v1));
  expect(r.ok).toBe(true);
  if (!r.ok) return;
  expect(r.doc.version).toBe(2);
  expect(r.doc.nodes.p).toMatchObject({ surface: 'paint', castShadow: true, receiveShadow: true });
  expect(r.doc.assets).toEqual({});
  expect(r.doc.environment).toEqual(DEFAULT_ENVIRONMENT);
  expect(parseScene(serializeScene(r.doc))).toEqual({ ok: true, doc: r.doc });
});
it('round-trips a scene with a model, a light, an asset and an environment', () => { /* build with factories; parse(serialize(d)) equals d */ });
it.each([
  ['model with unknown asset',        (d) => { d.nodes.m.assetId = HASH_B; }],
  ['environment with unknown asset',  (d) => { d.environment.source = { kind: 'asset', assetId: HASH_B }; }],
  ['model pointing at an hdri asset', (d) => { d.assets[HASH_A].kind = 'hdri'; }],
  ['asset key differs from id',       (d) => { d.assets.x = { ...d.assets[HASH_A] }; delete d.assets[HASH_A]; }],
  ['light key overridden on a prop',  (d) => { d.shots.s.overrides.p = { intensity: 5 }; }],
  ['kelvin out of range',             (d) => { d.nodes.l.colorKelvin = 1500; }],
  ['negative intensity',              (d) => { d.nodes.l.intensity = -1; }],
  ['cone out of range',               (d) => { d.nodes.l.coneDeg = 170; }],
  ['soft box below minimum size',     (d) => { d.nodes.l.width = 0.01; }],
  ['shadow map size not allowed',     (d) => { d.nodes.l.shadowMapSize = 1000; }],
  ['exposure out of range',           (d) => { d.environment.exposureEv = 25; }],
])('rejects %s', (_n, corrupt) => { /* expect reason 'invalid' */ });

// edit.test.ts
it('updateNode writes overridable keys to the active shot and others to the base', () => {
  const d = lit();                                        // light 'l', prop 'p', shot 's'
  updateNode(d, 's', 'l', { intensity: 50, name: 'Key' });
  expect(d.shots.s.overrides.l).toEqual({ intensity: 50 });
  expect(d.nodes.l.intensity).toBe(1000);
  expect(d.nodes.l.name).toBe('Key');
});
it.each([
  ['a key the kind does not have', 'p', { intensity: 5 }],
  ['an identity key',              'l', { id: 'x' }],
  ['an invalid value',             'l', { colorKelvin: 99 }],
  ['a non-finite value',           'l', { intensity: Number.NaN }],
])('updateNode refuses %s and changes nothing', (_n, id, patch) => {
  const d = lit(); const before = structuredClone(d);
  expect(() => updateNode(d, null, id, patch)).toThrow(); expect(d).toEqual(before);
});
it('updateNode works on an Immer draft', () => { /* produce(d, (draft) => updateNode(draft, 's', 'l', { coneDeg: 30 })) */ });
it('pruneAssets removes only unreferenced entries', () => { /* two assets, one model; returns [unusedId]; referenced one stays */ });
it('duplicating a model shares its asset', () => { /* copy.assetId === original.assetId */ });
it('every edit leaves a document that still parses', () => { /* updateNode, addAsset, setEnvironment, duplicateNode, removeNode */ });
```

- [ ] **Step 2: Run** `npx vitest run src/core`; expected: FAIL.
- [ ] **Step 3: Implement** the schema, migration, factories and edit functions, and update the call sites.
- [ ] **Step 4: Run** `npm run typecheck && npm run lint && npm test && npm run e2e`; expected: PASS (existing behaviour unchanged; stored M0 scenes migrate).
- [ ] **Step 5: Commit** with message `feat(core): scene document version 2 with models, lights, assets and environment`.

---

### Task 2: Light and colour maths

**Files:**
- Create: `src/core/light/kelvin.ts`, `photometry.ts`, `exposure.ts`, `irradiance.ts`, `presets.ts`
- Test: one `*.test.ts` beside each

**Interfaces:**
- Produces:

```ts
// kelvin.ts
export function kelvinToLinearRgb(kelvin: number): { r: number; g: number; b: number };
// photometry.ts
export function spotCandela(lumens: number, coneDeg: number): number;       // lm / (2*pi*(1 - cos(coneDeg/2)))
export function pointCandela(lumens: number): number;                       // lm / (4*pi)
export function softboxNits(lumens: number, width: number, height: number): number;   // lm / (pi * width * height)
export const MAX_SHADOW_CASTERS = 4;
export function shadowCasterIds(lights: readonly LightNode[]): string[];    // enabled, visible, castShadow, not softbox; first MAX in order
// exposure.ts
export function exposureFromEv(ev: number): number;                         // 1 / (1.2 * 2^ev)
export function evForAverageLuminance(nits: number): number;                // log2(nits / (0.18 * 1.2)), clamped to -6..20
// irradiance.ts
export function upIrradianceOfEquirect(rgb: Float32Array, width: number, height: number, channels: 3 | 4): number;
// presets.ts
export type LightPreset = { id: string; label: string; lightType: LightType; patch: Partial<LightNode> };
export const LIGHT_PRESETS: readonly LightPreset[];
```

- `kelvinToLinearRgb`: Planckian-locus chromaticity (the Kim et al. 2002 cubic approximation, valid 1667 K to 25000 K), converted xyY to XYZ to linear sRGB, negative channels clamped to 0, then scaled so the largest channel is 1. Input is clamped to 2000..10000. Cite the source in a comment.
- `upIrradianceOfEquirect`: the image is equirectangular with row 0 at the zenith. Returns the irradiance on an upward-facing horizontal surface: the sum over pixels in the upper hemisphere of `luminance * cos(polar) * solidAngle`, where luminance is `0.2126 r + 0.7152 g + 0.0722 b`, polar is the angle from the zenith at the pixel centre, and the pixel's solid angle is `(2*pi/width) * (pi/height) * sin(polar)`.
- `LIGHT_PRESETS` (typical values, not manufacturer data; say so in a comment):

| id | label | type | values |
|---|---|---|---|
| `practical` | Practical bulb | point | 800 lm, 2700 K |
| `led-panel` | Small LED panel | softbox | 3000 lm, 5600 K, 0.3 x 0.3 m |
| `softbox` | Large soft box | softbox | 15000 lm, 5600 K, 0.9 x 1.2 m |
| `fresnel` | Fresnel spot | spot | 15000 lm, 3200 K, cone 30, penumbra 0.2 |
| `sun` | Sun | sun | 100000 lux, 5600 K |
| `moon` | Moon | sun | 0.25 lux, 4100 K |

- [ ] **Step 1: Write the failing tests.**

```ts
// kelvin.test.ts
it('normalises the largest channel to 1 and stays in range', () => {
  for (const k of [2000, 3200, 4300, 5600, 6500, 10000]) {
    const c = kelvinToLinearRgb(k);
    expect(Math.max(c.r, c.g, c.b)).toBeCloseTo(1, 6);
    for (const v of [c.r, c.g, c.b]) { expect(v).toBeGreaterThanOrEqual(0); expect(v).toBeLessThanOrEqual(1); }
  }
});
it('is warm below 5000 K and cool above 8000 K', () => {
  const warm = kelvinToLinearRgb(3200); expect(warm.r).toBe(1); expect(warm.r).toBeGreaterThan(warm.g); expect(warm.g).toBeGreaterThan(warm.b);
  const cool = kelvinToLinearRgb(9000); expect(cool.b).toBe(1); expect(cool.b).toBeGreaterThan(cool.r);
});
it('gets bluer as temperature rises', () => {
  const ratio = (k: number) => { const c = kelvinToLinearRgb(k); return c.b / c.r; };
  const ks = [2000, 2500, 3200, 4300, 5600, 6500, 8000, 10000];
  for (let i = 1; i < ks.length; i++) expect(ratio(ks[i]!)).toBeGreaterThan(ratio(ks[i - 1]!));
});
it('clamps out-of-range input', () => { expect(kelvinToLinearRgb(500)).toEqual(kelvinToLinearRgb(2000)); expect(kelvinToLinearRgb(50000)).toEqual(kelvinToLinearRgb(10000)); });
it('matches the chromaticity of the source formula at 6500 K', () => {
  // before normalisation and conversion: x = 0.3135, y = 0.3237 (to 3 decimals); expose the xy step for this test
});

// photometry.test.ts
it('converts spot lumens through the cone solid angle', () => { expect(spotCandela(1000, 60)).toBeCloseTo(1000 / (2 * Math.PI * (1 - Math.cos(Math.PI / 6))), 6); });
it('a narrower cone is more intense', () => { expect(spotCandela(1000, 20)).toBeGreaterThan(spotCandela(1000, 60)); });
it('converts point and soft-box output', () => {
  expect(pointCandela(4 * Math.PI)).toBeCloseTo(1, 9); expect(softboxNits(Math.PI, 1, 1)).toBeCloseTo(1, 9); expect(softboxNits(Math.PI, 0.5, 2)).toBeCloseTo(1, 9);
});
it('limits shadow casters to four, skipping soft boxes, disabled and hidden lights', () => { /* seven lights -> four ids in order */ });

// exposure.test.ts
it('follows the EV definition', () => { expect(exposureFromEv(0)).toBeCloseTo(1 / 1.2, 9); expect(exposureFromEv(1)).toBeCloseTo(exposureFromEv(0) / 2, 9); });
it('auto exposure lands the average on 18% grey', () => { for (const L of [0.5, 40, 5000]) expect(L * exposureFromEv(evForAverageLuminance(L))).toBeCloseTo(0.18, 6); });
it('clamps to the allowed range', () => { expect(evForAverageLuminance(0)).toBe(-6); expect(evForAverageLuminance(1e12)).toBe(20); });

// irradiance.test.ts
it('a uniform sky of luminance L gives irradiance pi * L', () => {
  const w = 256, h = 128, rgb = new Float32Array(w * h * 3).fill(2);
  expect(upIrradianceOfEquirect(rgb, w, h, 3)).toBeCloseTo(Math.PI * 2, 2);
});
it('light only below the horizon gives zero', () => { /* lower half 5, upper half 0 -> 0 */ });
it('reads four-channel data', () => { /* same uniform sky with channels 4 -> pi * L */ });

// presets.test.ts
it('every preset produces a valid light', () => { /* createLight(type) merged with patch passes the light schema */ });
```

- [ ] **Step 2: Run** `npx vitest run src/core/light`; expected: FAIL.
- [ ] **Step 3: Implement** the five files.
- [ ] **Step 4: Run** `npx vitest run src/core/light && npm run lint`; expected: PASS.
- [ ] **Step 5: Commit** with message `feat(core): colour temperature, photometry, exposure and environment irradiance`.

---

### Task 3: Asset storage

**Files:**
- Create: `src/storage/opfsAssets.ts`, `src/storage/idbAssets.ts`, `src/storage/memoryAssets.ts`, `src/storage/assetGc.ts`
- Modify: `src/storage/types.ts`, `src/storage/index.ts`, `src/storage/opfsStorage.ts`, `src/storage/idbStorage.ts`, `src/storage/autosave.ts`, `src/app/sceneSession.ts`, `src/app/boot.ts`
- Test: beside each; extend `src/storage/index.test.ts`, `src/app/sceneSession.test.ts`

**Interfaces:**
- Consumes: `referencedAssetIds`, `pruneAssets` (Task 1).
- Produces:

```ts
export interface AssetStorage {
  has(id: string): Promise<boolean>;
  put(id: string, data: Blob): Promise<void>;        // no-op if present; rejects StorageError('quota')
  get(id: string): Promise<Blob>;                    // rejects StorageError('not-found')
  remove(id: string): Promise<void>;                 // no error if absent
  list(): Promise<string[]>;
}
export type SceneSummary = { id: string; title: string; modified: number; assetIds: string[] };
export type AppStorage = { scenes: SceneStorage; assets: AssetStorage };   // not `Storage`: that name is the DOM type of localStorage
export function openStorage(): Promise<AppStorage>;
export function createMemoryAssets(): AssetStorage;
export function removeUnreferencedAssets(storage: AppStorage): Promise<string[]>;   // returns removed ids
export async function sha256Hex(data: ArrayBuffer): Promise<string>;             // falls back to a bundled pure implementation when crypto.subtle is absent
```

- OPFS blobs live at `assets/<id>`; IndexedDB uses a second object store `assets` in the same database. A summary missing `assetIds` (written by M0) reads as `[]`.
- `sha256Hex`: `crypto.subtle` exists only in secure contexts, and the app must work over a plain-HTTP local address. Use `crypto.subtle.digest` when present, otherwise a small pure TypeScript SHA-256 in `src/storage/sha256.ts`, verified against the standard test vectors for `""` and `"abc"`.
- Autosave writes `assetIds: referencedAssetIds(doc)` in the summary.
- The one-time IndexedDB to OPFS copy also copies asset blobs.
- `removeUnreferencedAssets` removes every stored blob whose id appears in no scene summary. The session runs it after a scene is deleted and once after boot. It never runs while a save is in flight.
- On entering a scene the session calls `pruneAssets` on the loaded document before it becomes editable (no history entry).
- In no-storage mode the session provides `createMemoryAssets()` so imports work for the session.
- `SessionView` exposes `assets: AssetStorage | null`.

- [ ] **Step 1: Write the failing tests** (in-memory OPFS fake and `fake-indexeddb`, as in M0):

```ts
it.each(backends)('%s: put, has, get, list, remove', async (_n, make) => {
  const a = await make(); const blob = new Blob([new Uint8Array([1, 2, 3])]);
  await a.put(ID, blob); await a.put(ID, new Blob(['ignored']));
  expect(await a.has(ID)).toBe(true); expect(new Uint8Array(await (await a.get(ID)).arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]));
  expect(await a.list()).toEqual([ID]);
  await a.remove(ID); await a.remove(ID);
  await expect(a.get(ID)).rejects.toMatchObject({ code: 'not-found' });
});
it.each(backends)('%s: maps a full disk to quota', ...);
it('sha256Hex matches the standard vectors with and without crypto.subtle', async () => {
  for (const stub of [false, true]) {
    if (stub) vi.stubGlobal('crypto', { getRandomValues: crypto.getRandomValues.bind(crypto) });
    expect(await sha256Hex(new TextEncoder().encode('abc').buffer)).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    expect(await sha256Hex(new ArrayBuffer(0))).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
  }
});
it('removes only blobs no scene refers to', async () => { /* two scenes share A, one has B, C is orphaned -> removes [C] */ });
it('treats an M0 summary without assetIds as referring to nothing', ...);
it('copies asset blobs when migrating IndexedDB to OPFS', ...);
it('session: deleting the last scene that uses an asset removes its blob; a shared asset stays', ...);
it('session: a scene with a missing blob still boots editable and keeps its reference when saved', ...);
```

- [ ] **Step 2: Run** `npx vitest run src/storage src/app`; expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npm run typecheck && npm run lint && npm test && npx playwright test e2e/persistence.spec.ts e2e/storage.spec.ts e2e/lan.spec.ts`; expected: PASS.
- [ ] **Step 5: Commit** with message `feat(storage): content-addressed asset storage with garbage collection`.

---

### Task 4: Model import and rendering

**Files:**
- Create: `src/engine/assets/loaders.ts`, `src/engine/assets/assetCache.ts`, `src/engine/assets/useModel.ts`, `src/engine/ModelMesh.tsx`, `src/ui/importModel.ts`, `public/draco/*`, `public/basis/*`, `e2e/models.spec.ts`, `e2e/fixtures/*.glb`
- Modify: `src/engine/SceneNodes.tsx`, `src/engine/E2EHook.tsx`, `src/ui/Toolbar.tsx`, `src/ui/InspectorPanel.tsx`, `src/ui/HierarchyPanel.tsx`, `src/app/App.tsx`, `vite.config.ts` (precache `hdr,exr,bin,json`), `package.json` (`three-mesh-bvh`)
- Test: `src/engine/assets/assetCache.test.ts`, `src/ui/importModel.test.ts`

**Interfaces:**
- Consumes: `AssetStorage`, `sha256Hex` (Task 3); `addAsset`, `createModel` (Task 1).
- Produces:

```ts
// assetCache.ts — one per app; counts references per asset id
export type ModelTemplate = { scene: THREE.Object3D; size: THREE.Vector3 };    // size: bounding box in metres
export interface AssetCache {
  acquireModel(id: string): Promise<ModelTemplate>;    // loads once; rejects AssetError('missing' | 'invalid')
  releaseModel(id: string): void;                      // at zero references: dispose geometries, materials, textures, BVH
  stats(): { models: number; references: number };
}
export function createAssetCache(deps: { getBlob(id: string): Promise<Blob>; parseModel(data: ArrayBuffer): Promise<THREE.Object3D> }): AssetCache;
export class AssetError extends Error { code: 'missing' | 'invalid' | 'too-large' | 'unsupported'; }

// importModel.ts
export const MAX_MODEL_BYTES = 200 * 1024 * 1024;
export type ImportResult = { ok: true; nodeId: string } | { ok: false; message: string };
export function importModelFile(file: File, deps: { assets: AssetStorage; parseModel(data: ArrayBuffer): Promise<unknown> }): Promise<ImportResult>;
```

- Loaders: `GLTFLoader` with `DRACOLoader` (decoder path `/draco/`), `MeshoptDecoder`, and `KTX2Loader` (transcoder path `/basis/`). Copy the decoder files from the installed `three` package into `public/` with a small npm script `copy-decoders` run by `postinstall`, so the versions always match; commit the copies.
- Instances: each model node renders a clone of the template that shares geometries and materials (`SkeletonUtils.clone` so skinned models work). The cache computes a bounds tree per geometry with `three-mesh-bvh` and installs its accelerated raycast.
- `ModelMesh`: while loading, a wireframe box the size of 1 m; when the blob is missing or invalid, a red wireframe box of 1 m with the node's name, and the hierarchy row shows a warning icon with the accessible name "Missing file". Applies `castShadow` / `receiveShadow` to every mesh. Selectable by tap like props.
- Import flow (toolbar button "Import model", a file input accepting `.glb,.gltf`): reject, with these exact messages and without storing anything, a file over `MAX_MODEL_BYTES` ("That file is larger than 200 MB."), a `.gltf` whose JSON has any `uri` not starting with `data:` ("That .gltf file refers to other files. Export it as a single .glb file."), and anything the loader cannot parse ("That file could not be read as a 3D model."). Otherwise: hash, `assets.put`, then one `apply` that adds the asset entry and a model node named after the file (without extension), then select it and drop it to the floor. If `put` rejects with quota: "There is not enough storage space for that file."
- The file is parsed before it is stored, so an unreadable file never leaves a blob behind.
- Inspector for a model: Name, transforms, "Size" (read-only, bounding box in metres to 2 decimals, after scale), Cast shadow, Receive shadow, Visible, Duplicate, Drop to floor, Delete.
- `window.__lightStudioE2E` gains `rendererMemory(): { geometries: number; textures: number }` and `cacheStats()`.
- Fixtures: generate `e2e/fixtures/cube.glb` (a 1 m cube), `cube-draco.glb`, and `broken.glb` (first 64 bytes of a valid file) with a small script kept in `e2e/fixtures/README.md`; do not commit third-party models.

- [ ] **Step 1: Write the failing tests.**

```ts
// assetCache.test.ts (fake getBlob/parseModel returning three.js objects with spy-able dispose)
it('loads once for concurrent acquires', async () => { /* two acquires -> parseModel called once; stats references 2 */ });
it('disposes only when the last reference is released', async () => { /* release once -> dispose not called; again -> geometry, material and texture dispose each called once; stats models 0 */ });
it('a failed load rejects with a code and can be retried', async () => { /* getBlob rejects not-found -> AssetError missing; next acquire calls getBlob again */ });
it('release before the load finishes does not leak', async () => { /* acquire, release, then resolve -> disposed, stats models 0 */ });

// importModel.test.ts
it.each([
  ['too large',          bigFile,     'That file is larger than 200 MB.'],
  ['gltf with externals', gltfExternal, 'That .gltf file refers to other files. Export it as a single .glb file.'],
  ['unparseable',        garbage,     'That file could not be read as a 3D model.'],
])('refuses a %s file and stores nothing', async (_n, file, message) => {
  const r = await importModelFile(file, deps);
  expect(r).toEqual({ ok: false, message }); expect(await deps.assets.list()).toEqual([]); expect(Object.keys(S().doc.nodes)).toEqual([]);
});
it('adds the asset and the node as one undo step', async () => { /* ok; doc has asset + model node; undo removes the node; blob stays stored */ });
it('importing the same file twice stores one blob and makes two nodes', ...);
it('reports a full disk', async () => { /* put rejects quota -> message; no node, no asset entry */ });
```

```ts
// e2e/models.spec.ts
test('import, see, select, save and reload a model', async ({ page }) => {
  await page.goto('/?e2e');
  await page.getByLabel('Import model', { exact: true }).setInputFiles('e2e/fixtures/cube.glb');
  await expect(page.getByRole('treeitem', { name: 'cube', exact: true })).toBeVisible();
  await expect(page.getByLabel('Size', { exact: true })).toHaveText('1.00 x 1.00 x 1.00 m');
  // the model is drawn: the pixel at its screen point differs from an empty point
  // reload: still listed, still drawn
});
test('a Draco-compressed model loads offline', ...);                 // context.setOffline(true) before the import
test('a broken file shows a message and adds nothing', ...);
test('a scene whose model file is missing opens with a placeholder', async ({ page }) => {
  // import, wait for save, delete the blob from OPFS directly, reload:
  // treeitem still there, "Missing file" visible, edit a transform, reload again: the node and its reference survive
});
test('adding and removing 50 models returns GPU memory to baseline', async ({ page }) => {
  // record rendererMemory(); 50 times: import, delete; expect geometries and textures to equal the baseline
});
```

- [ ] **Step 2: Run** the unit tests and `npx playwright test e2e/models.spec.ts`; expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npm run typecheck && npm run lint && npm test && npm run e2e`; expected: PASS.
- [ ] **Step 5: Commit** with message `feat: model import with a reference-counted asset cache`.

---

### Task 5: Gesture inputs and view modes

**Files:**
- Create: `src/ui/gestureInput.ts`, `src/ui/SliderField.tsx`, `src/ui/ViewControls.tsx`
- Modify: `src/ui/InspectorPanel.tsx` (colour field uses the shared helper), `src/store/editorStore.ts`, `src/ui/Toolbar.tsx`, `src/storage/autosave.ts`
- Test: `src/ui/SliderField.test.tsx`, `src/ui/ViewControls.test.tsx`, extend `src/storage/autosave.test.ts`

**Interfaces:**
- Produces:

```ts
// gestureInput.ts
export function bindGestureInput(el: HTMLInputElement, onValue: (value: string) => void): () => void;
// `input` previews inside a store gesture, `change` commits and ends it, `blur` and the returned cleanup end it.

// SliderField.tsx
export function SliderField(props: { label: string; value: number; min: number; max: number; step: number;
  unit?: string; disabled?: boolean; scale?: 'linear' | 'log'; onChange(value: number): void }): JSX.Element;
// a range input plus a NumberField showing the same value; both commit through onChange

// editorStore additions
viewMode: 'layout' | 'lit';  clay: boolean;
setViewMode(m: 'layout' | 'lit'): void;  setClay(on: boolean): void;
```

- `SliderField` with `scale: 'log'` maps the range input's position logarithmically between `min` and `max` (used for intensity, which spans 0.1 to 200000); the number field always shows the real value.
- `ViewControls`: a two-option control "Layout" / "Lit" and a toggle "Clay", in the toolbar. Defaults `viewMode: 'layout'`, `clay: false`. When a scene is entered, `viewMode` becomes `'lit'` if the document has any light node, otherwise `'layout'`.
- Autosave gains `maxWaitMs` (default 5000): during a long drag the debounce keeps restarting, so a save is forced once that much time has passed since the first unsaved change.

- [ ] **Step 1: Write the failing tests.**

```ts
it('a drag previews each value and is one undo step', () => { /* fire input x3 then change -> onChange called with each; store has one history entry; undo restores the start */ });
it('a blur without a change adds no undo step', ...);
it('log scale maps the ends and the middle', () => { /* min 0.1, max 1000: position 0 -> 0.1, 1 -> 1000, 0.5 -> 10 */ });
it('typing in the number field commits like the slider', ...);
it('rejects typed values outside the range and keeps the previous one', ...);
it('autosave saves within maxWaitMs during continuous changes', async () => { /* a change every 500 ms for 8 s -> at least one write by 5 s */ });
it('opens a scene with lights in Lit view and one without in Layout view', ...);
```

- [ ] **Step 2: Run**; expected: FAIL.
- [ ] **Step 3: Implement**, moving the colour field's wiring onto `bindGestureInput` without changing its behaviour (its existing tests must pass unchanged).
- [ ] **Step 4: Run** `npm run typecheck && npm run lint && npm test`; expected: PASS.
- [ ] **Step 5: Commit** with message `feat(ui): gesture-committing sliders, view modes and bounded autosave delay`.

---

### Task 6: Lights

**Files:**
- Create: `src/engine/LightObject.tsx`, `src/ui/LightSection.tsx`, `e2e/lights.spec.ts`
- Modify: `src/engine/SceneNodes.tsx`, `src/engine/Viewport.tsx`, `src/engine/WorkLight.tsx`, `src/engine/E2EHook.tsx`, `src/ui/actions.ts`, `src/ui/Toolbar.tsx`, `src/ui/InspectorPanel.tsx`
- Test: `src/engine/LightObject.test.tsx`, `src/ui/LightSection.test.tsx`

**Interfaces:**
- Consumes: Task 1 light nodes and `updateNode`; Task 2 maths and presets; Task 5 `SliderField`, `viewMode`.
- Produces: `LightObject({ node }: { node: LightNode })`; `addLight(presetId: string): void` in `actions.ts`.

- Mapping, all values from `core/light`:
  - `sun`: `DirectionalLight`, `intensity = node.intensity` (lux).
  - `spot`: `SpotLight`, `intensity = spotCandela(lumens, coneDeg)`, `angle = coneDeg / 2` in radians, `penumbra`, `decay = 2`, `distance = 0`.
  - `point`: `PointLight`, `intensity = pointCandela(lumens)`, `decay = 2`, `distance = 0`.
  - `softbox`: `RectAreaLight`, `intensity = softboxNits(lumens, width, height)`, `width`, `height`. Initialise the area-light uniforms once, as the installed three version requires.
  - Colour from `kelvinToLinearRgb`, set as a linear colour. A light contributes only when `enabled`, `visible`, and `viewMode === 'lit'`.
  - Directional and spot lights aim along the node's local negative Z: their `target` is a child object at `(0, 0, -1)` in the light's local space.
- Layout view renders `WorkLight` and no scene lights; Lit view renders scene lights and no `WorkLight`.
- Each light has a pickable helper, unlit and not shadow-casting, drawn in both views: a small body (0.15 m) plus an outline of its beam (sun: arrow; spot: cone to 1 m; point: sphere outline; soft box: its rectangle with a short direction tick). The helper is tinted with the light's colour and dimmed when disabled. Tapping it selects the light; the gizmo moves and rotates it; scale mode is unavailable for lights (the Scale button is disabled while a light is selected).
- Add menu gains a "Lights" group listing the six presets by label. `addLight` creates the light from its preset, names it by label with a counter, places it 2 m above the floor at the origin (sun: rotated to elevation 45 degrees, azimuth 135 degrees), selects it, and switches to Lit view, all as one undo step.
- `LightSection` in the inspector, by type: On (toggle); Colour temperature (slider 2000 to 10000 step 50, with preset buttons 2700, 3200, 4300, 5600, 6500); Intensity (log slider; label "Illuminance (lux)" for sun, range 0.01 to 200000; "Output (lumens)" otherwise, range 1 to 200000); for spot: Cone angle (2 to 160) and Edge softness (0 to 1); for soft box: Width and Height (0.05 to 10 m) and the note "Soft boxes do not cast shadows in this version."; for sun: Elevation (0 to 90) and Azimuth (0 to 360), which read from and write to the node's rotation. Every control commits through `updateNode` with the active shot.
- `window.__lightStudioE2E` gains `luminanceAt(point): number`, the linear scene luminance at a page point before exposure and tone mapping (rendered to a float target; if float targets are unavailable, the hook returns `null` and tests that need it are skipped with a message).

- [ ] **Step 1: Write the failing tests.**

```tsx
// LightObject.test.tsx (@react-three/test-renderer)
it.each([
  ['spot',    { intensity: 1000, coneDeg: 60 }, (l) => { expect(l.type).toBe('SpotLight'); expect(l.intensity).toBeCloseTo(spotCandela(1000, 60), 6); expect(l.angle).toBeCloseTo(Math.PI / 6, 6); expect(l.decay).toBe(2); }],
  ['point',   { intensity: 800 },               (l) => { expect(l.type).toBe('PointLight'); expect(l.intensity).toBeCloseTo(pointCandela(800), 6); }],
  ['softbox', { intensity: 3000, width: 0.5, height: 2 }, (l) => { expect(l.type).toBe('RectAreaLight'); expect(l.intensity).toBeCloseTo(softboxNits(3000, 0.5, 2), 6); }],
  ['sun',     { intensity: 100000 },            (l) => { expect(l.type).toBe('DirectionalLight'); expect(l.intensity).toBe(100000); }],
])('maps a %s light', async (type, patch, check) => { /* render in lit view; find the light; check */ });
it('uses the kelvin colour', async () => { /* 3200 K -> light.color equals kelvinToLinearRgb(3200) within 1e-6 */ });
it('contributes nothing when disabled, hidden or in Layout view', async () => { /* light absent or intensity 0 in each case; helper still present */ });
it('aims along local negative Z', async () => { /* rotate the node 90 degrees about Y -> target world position is at -X of the light */ });
it('a shot override changes the rendered intensity', ...);

// LightSection.test.tsx
it('shows lux for the sun and lumens for the others', ...);
it('colour temperature preset buttons commit one edit', ...);
it('elevation and azimuth round-trip through the rotation', () => { /* set 30 and 200 -> fields read 30 and 200; the light's direction matches */ });
it('rejects out-of-range typed values', () => { /* kelvin 500, cone 170, width 0 -> previous value kept, no history entry */ });
```

```ts
// e2e/lights.spec.ts
test('adding a light switches to Lit view and lights the scene', ...);
test('illuminance follows the inverse-square law', async ({ page }) => {
  // a white matte plane facing a spot light head-on at distance d, then 2d (move the light with the inspector);
  // luminanceAt(planeCentre) at d divided by at 2d is 4 within 2%
});
test('a narrower spot cone is brighter at its centre', ...);
test('warm and cool lights tint a grey surface', ...);                       // 3200 K: red > blue at the lit pixel; 9000 K: blue > red
test('extreme values never blank the frame', async ({ page }) => {
  // intensity 0, cone 2 and 160, soft box 0.05 x 0.05, kelvin 2000 and 10000: after each, distinct pixel colours > 8 and no console error
});
test('light edits are one undo step each and survive a reload', ...);
```

- [ ] **Step 2: Run**; expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npm run typecheck && npm run lint && npm test && npm run e2e`; expected: PASS.
- [ ] **Step 5: Commit** with message `feat: physical lights with presets and an inspector section`.

---

### Task 7: Shadows

**Files:**
- Create: `src/engine/shadows.ts`
- Modify: `src/engine/Viewport.tsx`, `src/engine/LightObject.tsx`, `src/engine/PropMesh.tsx`, `src/engine/ModelMesh.tsx`, `src/ui/LightSection.tsx`, `e2e/lights.spec.ts`
- Test: `src/engine/shadows.test.ts`

**Interfaces:**
- Consumes: `shadowCasterIds`, `MAX_SHADOW_CASTERS` (Task 2).
- Produces:

```ts
export function fitDirectionalShadow(light: THREE.DirectionalLight, bounds: THREE.Box3): void;
export function fitSpotShadow(light: THREE.SpotLight, bounds: THREE.Box3): void;
export const SHADOW_BIAS = -0.0005;  export const SHADOW_NORMAL_BIAS = 0.02;
```

- Renderer: soft shadow maps (`PCFSoftShadowMap`), enabled in Lit view only.
- A light casts shadows when its id is in `shadowCasterIds(resolved lights)`. Its map size is `shadowMapSize`.
- `fitDirectionalShadow`: sets the orthographic shadow camera to enclose `bounds` as seen from the light's direction, with `near` and `far` covering the bounds along that direction plus a 5% margin. `fitSpotShadow`: `near = max(0.05, distance to the nearest point of bounds)`, `far = distance to the farthest corner` plus 5%. Bounds are the world box of all visible shadow-casting meshes plus the floor disc under them; refit when a node's transform, visibility or geometry changes, at most once per frame. Empty bounds leave a 10 m default box around the origin.
- The grid floor does not receive shadows; in Lit view a shadow-only ground plane at `y = 0` receives them so objects look grounded.
- `LightSection`: "Cast shadows" toggle and "Shadow quality" (Low 512, Medium 1024, High 2048, Very high 4096). When four other lights already cast shadows, turning the toggle on is refused and the section shows "Only four lights can cast shadows at once. Turn shadows off on another light first." For a soft box the toggle is absent.

- [ ] **Step 1: Write the failing tests.**

```ts
it('fits a directional shadow camera around the bounds', () => {
  // light pointing straight down above a box from (-2,0,-3) to (2,1,3): every corner of the box,
  // transformed into the shadow camera's clip space, lies within [-1, 1] on all three axes; and the frustum
  // is no more than 10% larger than the box's extent on each axis
});
it('fits for an oblique sun', () => { /* elevation 30: same containment assertion */ });
it('fits a spot near and far to the scene', () => { /* box 3 m to 5 m away -> near <= 3, far >= distance to farthest corner, far < 1.1 * that */ });
it('uses a default box when there is nothing to shadow', ...);
```

```ts
// e2e/lights.spec.ts
test('a box casts a shadow on the ground', async ({ page }) => {
  // sun at elevation 45; luminanceAt a ground point inside the expected shadow is below 0.5 x a ground point outside it;
  // turning Cast shadows off makes the two equal within 5%
});
test('a fifth shadow-casting light is refused', async ({ page }) => {
  // add five spots; the fifth's Cast shadows toggle is off with the message shown; the canvas still renders; no console error
});
test('a soft box offers no shadow toggle and shows the note', ...);
```

- [ ] **Step 2: Run**; expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npm run typecheck && npm run lint && npm test && npm run e2e`; expected: PASS.
- [ ] **Step 5: Commit** with message `feat(engine): fitted soft shadows with a four-light limit`.

---

### Task 8: Environment and exposure

**Files:**
- Create: `src/engine/Environment.tsx`, `src/engine/Exposure.tsx`, `src/ui/EnvironmentPanel.tsx`, `public/hdri/*.hdr`, `public/hdri/manifest.json`, `ASSETS.md`, `scripts/hdri-manifest.mjs`, `e2e/environment.spec.ts`
- Modify: `src/engine/assets/assetCache.ts` (environment textures), `src/engine/assets/loaders.ts`, `src/engine/Viewport.tsx`, `src/engine/E2EHook.tsx`, `src/ui/Toolbar.tsx`, `src/ui/actions.ts`, `e2e/viewport.spec.ts`
- Test: `src/engine/Exposure.test.ts`, `src/ui/EnvironmentPanel.test.tsx`

**Interfaces:**
- Consumes: `Environment`, `setEnvironment` (Task 1); `exposureFromEv`, `evForAverageLuminance`, `upIrradianceOfEquirect` (Task 2); asset storage and cache.
- Produces: `AssetCache.acquireEnvironment(source: EnvironmentSource): Promise<{ texture: THREE.Texture; upIrradiance: number }>` and `releaseEnvironment(source)`; `meterAverageLuminance(): number | null` on the engine side, used by Auto.

- Bundled HDRIs: three equirectangular `.hdr` files at 1k resolution, named `interior`, `overcast`, `sunny`, from a source whose licence permits commercial redistribution (Poly Haven publishes under CC0; confirm on the asset's page at download time and record URL, author, licence and download date in `ASSETS.md`). If no acceptable source can be confirmed, ship none: the panel then lists only "None" and "Import…", and the report must say so. `scripts/hdri-manifest.mjs` computes each file's `upIrradiance` with the Task 2 function and writes `public/hdri/manifest.json` (`[{ name, label, file, upIrradiance }]`).
- Imported HDRIs: `.hdr` and `.exr`, up to 100 MB, stored as assets of kind `hdri` with `upIrradiance` computed at import. Refusals mirror Task 4's messages ("That file could not be read as an HDRI image.").
- `Environment` (Lit view only): sets the scene environment, and the background when `showBackground`, from the acquired texture; both intensities are `illuminanceLux / upIrradiance`; rotation about Y by `rotationDeg`. Source `none`: no environment, background a neutral dark grey. Layout view: no environment, the M0 background.
- `Exposure`: in Lit view the renderer's tone-mapping exposure is `exposureFromEv(environment.exposureEv)`; in Layout view it is 1. Tone mapping stays ACES Filmic.
- Metering: render the scene without helpers, gizmo or grid to a 64 by 64 float target with no tone mapping, and return the average luminance of the pixels (arithmetic mean). Returns `null` if float targets are unavailable.
- `EnvironmentPanel` (opened by a toolbar button "Environment"): Source (None, the bundled ones by label, imported ones by name, "Import…"); Illuminance (lux, log slider 0.01 to 200000) with preset buttons Night 1, Interior 300, Overcast 10000, Sunny 100000; Rotation (0 to 360); Show background; Exposure (EV, slider -6 to 20 step 0.1) and an "Auto" button. Auto meters once and commits `exposureEv`; if metering is unavailable or the scene is black, the button shows "Nothing to meter" and changes nothing. All commits go through `setEnvironment` as single undo steps.
- `addLight` (Task 6): after adding the light and switching to Lit view, if this is the scene's first light, meter on the next frame and set `exposureEv` inside the same gesture, so the add is still one undo step.

- [ ] **Step 1: Write the failing tests.**

```ts
// Exposure.test.ts
it('applies the document exposure in Lit view and 1 in Layout view', ...);
// EnvironmentPanel.test.tsx
it('lux presets commit one edit each', ...);
it('Auto commits the metered value', () => { /* meter stub returns 40 -> exposureEv equals evForAverageLuminance(40) */ });
it('Auto with nothing to meter changes nothing', () => { /* stub returns 0 and null -> no history entry; "Nothing to meter" shown */ });
it('choosing None clears the source', ...);
```

```ts
// e2e/environment.spec.ts
test('an environment lights the scene in proportion to its lux', async ({ page }) => {
  // a white matte plane, source 'overcast': luminanceAt(plane) at 10000 lux is 10 x the value at 1000 lux within 3%;
  // and equals illuminance / pi within 10% for an upward-facing white matte surface under an unoccluded sky
});
test('Auto exposure brings a lit scene to mid grey', async ({ page }) => {
  // after Auto, average displayed brightness of the canvas is between 25% and 60%; before, with EV 20, it is below 5%
});
test('importing an HDRI stores it, uses it, and it survives a reload', ...);
test('a broken HDRI shows a message and changes nothing', ...);
test('adding the first light is one undo step including its exposure', ...);
test('the environment works offline', ...);
// e2e/viewport.spec.ts
test('a model and an HDRI come back after a lost WebGL context', async ({ page }) => {
  // import cube.glb, choose a bundled HDRI, Lit view; lose and restore the context;
  // the model pixel and a background pixel each match their colour before the loss
});
```

- [ ] **Step 2: Run**; expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npm run typecheck && npm run lint && npm test && npm run e2e`; expected: PASS.
- [ ] **Step 5: Commit** with message `feat: lux-calibrated HDRI environment and exposure`.

---

### Task 9: Clay mode and reference spheres

**Files:**
- Create: `src/engine/clay.ts`
- Modify: `src/engine/PropMesh.tsx`, `src/engine/ModelMesh.tsx`, `src/ui/actions.ts`, `src/ui/Toolbar.tsx`, `src/ui/InspectorPanel.tsx`, `e2e/lights.spec.ts`
- Test: `src/engine/clay.test.ts`

**Interfaces:**
- Produces:

```ts
export const CLAY = { color: '#808080', roughness: 0.5, metalness: 0 } as const;
export function clayMaterialFor(original: THREE.Material): THREE.Material;   // cached per original; keeps normalMap, skinning, side
export function disposeClayFor(original: THREE.Material): void;
export function addReferenceSphere(surface: 'chrome' | 'grey18'): void;      // in actions.ts
```

- Clay mode (`editorStore.clay`, either view): every prop with `surface: 'paint'` and every model mesh renders with its clay material; originals are untouched and return when clay is off. Reference spheres are never clayed. The asset cache disposes clay materials with their originals.
- Reference spheres are props: `shape: 'sphere'`, scale 0.25 (a 25 cm ball), `surface: 'chrome'` (white, metalness 1, roughness 0.02) or `'grey18'` (linear albedo 0.18, roughness 1, metalness 0). The Add menu gains "Chrome ball" and "Grey ball". `addReferenceSphere` places the ball 1.5 m in front of the editor camera along its view direction, not below 0.125 m above the floor, and selects it. The inspector shows "Surface" as read-only text for reference spheres and hides Colour.

- [ ] **Step 1: Write the failing tests.**

```ts
it('builds one clay material per original and keeps its normal map and side', ...);
it('returns the same clay material for the same original', ...);
it('disposeClayFor disposes and forgets it', ...);
```

```ts
// e2e/lights.spec.ts
test('clay mode removes colour and comes back off', async ({ page }) => {
  // a red box in Lit view under a white light: red > green + 40 at its pixel; Clay on: |r-g| and |g-b| below 12; Clay off: red again
});
test('a grey ball reflects 18% of the light and a chrome ball mirrors the environment', async ({ page }) => {
  // grey ball lit head-on by a point light: luminanceAt(ball centre) is 0.18 x the value for a white matte plane
  // at the same distance, within 10%;
  // chrome ball under a bundled HDRI: its centre pixel changes when the environment is rotated 180 degrees
});
test('reference spheres keep their surface in clay mode', ...);
```

- [ ] **Step 2: Run**; expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npm run typecheck && npm run lint && npm test && npm run e2e`; expected: PASS.
- [ ] **Step 5: Commit** with message `feat: clay mode and chrome and grey reference spheres`.

---

### Task 10: Carried-over fixes and milestone acceptance

**Files:**
- Modify: `src/ui/SceneMenu.tsx`, `src/ui/Toolbar.tsx` (menus close on an outside tap), `src/ui/RecoveryDialog.tsx`, `src/app/sceneSession.ts` (delete a damaged scene; stale scene id), `src/ui/AppShell.tsx` (Reload action on the read-only banner), `docs/manual-checks/`
- Create: `e2e/m1-acceptance.spec.ts`, `docs/manual-checks/m1-tablet.md`

- Menus (Add, Scene, Environment panel) close on a tap outside them and on Escape.
- The recovery dialog gains "Delete this scene" beside "Start a new scene", with a confirmation naming the scene id; it removes the damaged file and opens the newest remaining scene or a new one.
- The read-only banner gains a "Reload" button.
- `sceneSession`: `live.sceneId` is cleared whenever the session gives up a scene, so `deleteCurrent` can never act on a scene the tab no longer holds; unit test for the case "open a scene held by another tab, then delete" (must do nothing).
- Acceptance journey (all three projects): import `cube.glb`; add a Fresnel spot and aim it at the cube with the gizmo; add a Large soft box; choose the Overcast environment at 2000 lux; press Auto; turn Clay on and off; add a Grey ball; reload; assert the model, both lights with their values, the environment source and lux, the exposure value and the ball are all present, the view opens in Lit mode, and the frame is not blank.
- `docs/manual-checks/m1-tablet.md`: the M1 checklist for the real iPad and Android tablet, same format as M0: import a model from the device's files, add each light preset, drag sliders with a finger, check shadows, choose and rotate an environment, Auto exposure, clay, reference balls, reload, and a frame-rate impression with three shadowed spots and five models.

- [ ] **Step 1: Write the failing tests** for each item above (unit for the session change; e2e for menus, recovery delete, banner reload, and the journey).
- [ ] **Step 2: Run**; expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run the full suite:** `npm run typecheck && npm run lint && npm test && npm run e2e`; expected: all PASS on all projects.
- [ ] **Step 5: Commit** with message `feat: M1 acceptance journey and carried-over fixes`.
