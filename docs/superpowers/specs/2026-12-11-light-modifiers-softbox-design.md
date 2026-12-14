# Light modifiers: the soft box fitted to a lamp

## Why

On a set a soft box is not a light: it is a modifier mounted on a lamp head (lamp, box, diffusion). Light Studio today has a light *type*
`softbox` (a bare `RectAreaLight`, src/engine/LightObject.tsx) and offers "Large soft box" and "Small LED panel" as presets of it
(src/core/light/presets.ts). A cinematographer planning a shoot thinks "this lamp, with that box on it", rents and rigs it that way, and
expects the box's size, diffusion, interior and grid to change the light the way they do on set. The owner's request (2026-12-11): the soft
box must be a property of the light, with its own settings, affecting the simulation, not only the picture; built so umbrellas, beauty
dishes, reflectors, snoots and barn doors can follow.

## Goals

- A **modifier** is a record of its own, fitted to a lamp: at most one per lamp, configured independently of the lamp's own settings, added,
  turned off, replaced, reset and removed from the lamp's settings.
- The first modifier is the **soft box**, with the owner's properties: shape, dimensions, diffusion, interior, light control (grid, spill),
  and position.
- The soft box changes the **lighting simulation**: output leaving the box, the apparent source size (and so shadow softness and wrap), the
  distribution across its face, the angular spread (grid), and what the meter, the bounce pass and the plan show — all from one physical
  model in `src/core`.
- A new lamp, the **Monolight** (a bare LED monolight with a standard reflector), is what a soft box normally mounts on.
- Saved scenes convert and **look the same** (within 0.1 stop at each light's target).

## Non-goals

- The other modifiers (umbrella, beauty dish, reflector, snoot, barn doors). The data model and code layout must take them without change to
  the soft box; none is built now.
- The box as an occluder: its body does not cast shadows or block other lights.
- An exact octagonal or parabolic emitter: the renderer's soft lights are rectangles (see Constraints).

## Anti-goals (failure even if it works)

- **Effects without a physical cause.** No glow, bloom or blur added to "look soft". Every change a setting makes must come from the model
  below; every constant must be named, sourced (typical manufacturer stop-loss figures or geometry) and unit-tested.
- **A converted scene that changes its look** (more than 0.1 stop at a light's target, or a light that loses or gains a shadow unexpectedly).
- **An iPad that stutters**: the soft box stays within the quality tiers' budgets (shadow casters, map sizes, bounce sources).
- **Two answers for one light**: the renderer, the meter (Target reading), the bounce pass and the plan must read the same profile and output
  functions.

## Constraints (from the code)

- **three.js 0.187 `RectAreaLight`**: rectangular only, emits a cosine (Lambertian) distribution over the front hemisphere, casts no shadow.
- **Shadows**: at most `MAX_SHADOW_CASTERS` = 4 lights cast at once (src/core/light/photometry.ts); `PCFShadowMap` with a per-light
  `shadow.radius` (src/engine/Viewport.tsx). The **diffusion frame already gives a soft source a shadow** this way: a hidden shadow-casting
  spot behind the frame takes `FRAME_SPOT_SHARE` (0.6) of the flux, the area light the rest, and the blur grows with the frame's size
  (`withFrameShadows`, src/core/light/bounce.ts; `BounceLights.tsx`). The soft box reuses the proxy, but not its blur: that blur is capped at
  8 texels (`FRAME_SHADOW_RADIUS`), about 4°, while a 90×120 cm box at 1.5 m subtends about 40°, so it could not show size or distance.
- **Scene format**: zod schemas in src/core/schema/types.ts, `SCENE_VERSION` 9, migrations in src/core/schema/parse.ts (each N → N+1). Per-shot
  overrides list their keys (`OVERRIDABLE_KEYS`, `LIGHT_ONLY_OVERRIDE_KEYS`).
- **Quality tiers** (src/core/view/quality.ts) cap shadow map sizes and frame shadow lights per tier.
- The UI is tablet-first (settings drawer / bottom sheet, 44 px targets), with `SliderField`, active/default `Button`s for segmented choices,
  and the "a delete says what it did, with Undo" pattern.

## Approaches

**Where the modifier is stored**

- **A — a modifier record on the lamp (chosen).** `light.modifier: Modifier | null`, a discriminated union by `kind` (`'softbox'` now). Its
  own schema, defaults and reset; the lamp's fields are untouched by it. Overridable per shot as a whole record (as `gel` is).
- B — a separate scene node parented to the lamp. Rejected: the box cannot move apart from its lamp, so it would carry a transform it can
  never use, and selection, moving, duplicating and deleting would all need special cases. It would also list as an object of its own.

**How a soft-boxed lamp is simulated**

- **A — area light plus a soft-shadow proxy, with an angular mask (chosen).** The box's front face is a `RectAreaLight` of the box's
  effective emitting size; a hidden shadow-casting spot behind it (as for frames) gives a shadow blurred by the box's apparent size; a grid is
  a real angular cut-off applied to the area light in the shader. Shading wrap, falloff with distance and glossy highlights come from a real
  area source.
- B — a wide spot light. Rejected: a point source, so no wrap near the subject, a dot for a highlight, and size would only blur the shadow —
  against the anti-goal of effects without a physical cause.

**How soft shadows are made** (owner, 2026-12-11, after the builder check)

- **PCSS — percentage-closer soft shadows (chosen).** Per pixel, a blocker search in the shadow map finds the average occluder depth, the
  penumbra width follows from the source's size and the occluder-to-receiver distance, and the shadow is filtered over that width. Sharp
  where an object meets the floor, softer farther out, as under a real soft box. One shadow map per light.
- Keep the frame's capped PCF blur. Rejected: saturates at about 4°, so "larger or closer → softer" would hardly show.
- Several shadow-casting proxies across the face. Rejected: exact, but uses 3–4 of the 4 shadow casters for one box.

## Data model (scene version 10)

`src/core/schema/types.ts`:

- `LightTypeSchema` becomes `['sun', 'spot', 'point', 'panel', 'mono']`:
  - `panel` is today's `softbox` type renamed (an LED panel *is* a flat area source).
  - `mono` is the new bare monolight. Bare, it renders as a spot with a fixed standard reflector (cone and edge softness are the lamp's
    `coneDeg`/`penumbra`, defaulted to the reflector's; editable as for a spot).
- `LightNodeSchema` gains `modifier: ModifierSchema.nullable()`. Only `mono` and `spot` (Fresnel) may hold one; schema-level refinement
  rejects a modifier on `sun`, `point` or `panel`.
- `ModifierSchema = z.discriminatedUnion('kind', [SoftboxSchema])`, extensible by adding members. Every modifier has `enabled: boolean`.
- `SoftboxSchema` (lengths in centimetres, as the owner specified; ratios 0–1 shown as %):

  | Field | Type / range | Default |
  |---|---|---|
  | `kind` | `'softbox'` | |
  | `enabled` | boolean | true |
  | `shape` | `rectangle \| square \| octagon \| strip \| parabolic` | rectangle |
  | `widthCm` | 20–200 | 90 |
  | `heightCm` | 20–200 | 120 |
  | `depthCm` | 10–100 | 45 |
  | `keepAspect` | boolean | false |
  | `frontDiffusion` | boolean | true |
  | `innerDiffusion` | boolean | true |
  | `diffusionStrength` | 0–1 | 1 |
  | `interior` | `silver \| white` | silver |
  | `reflectiveEfficiency` | 0–1 | 0.9 (silver), 0.8 (white) |
  | `grid` | boolean | false |
  | `gridDeg` | 20 \| 30 \| 40 \| 50 | 40 |
  | `spillControl` | 0–1 | 1 |
  | `rollDeg` | 0–360 | 0 |
  | `showBody` | boolean | true (false for converted boxes) |

  Shape defaults when picked: square 90×90 (aspect locked 1:1 while square), strip 30×120, octagon 120×120, parabolic 120×120 depth 90.
  Picking an interior sets `reflectiveEfficiency` to that interior's default; the slider then fine-tunes it.
- `modifier` joins `LIGHT_ONLY_OVERRIDE_KEYS` and `OVERRIDABLE_KEYS` (a whole-record override).
- Defaults live in one place, `src/core/light/modifiers/softbox.ts` (`SOFTBOX_DEFAULTS`, `softboxDefaultsFor(shape)`), used by the factory,
  Reset and migration.

**Migration 9 → 10** (src/core/schema/parse.ts), in base nodes and shot overrides alike:

- Every light gets `modifier: null`.
- A `softbox` light with `max(width, height) >= 0.6 m` becomes `lightType: 'mono'` with a rectangle soft box of its size (clamped to
  20–200 cm), and its lumens divided by the default box's output factor, so the light leaving the box is what it was. Its `castShadow`
  stays as it was (false: old soft boxes never cast), so the look does not change.
- Any other `softbox` light becomes `panel`, unchanged.
- A `softbox` light with a side outside 20–200 cm stays a `panel` (clamping would change its look) [call].
- A converted soft box gets `showBody: false`, so its picture does not change; new boxes default to `true` [call].
- The 0.6 m threshold separates the shipped presets (LED panel 0.3 m, soft box 0.9×1.2 m) [call].

## Simulation (src/core/light/modifiers/softbox.ts; pure, unit-tested)

**Where the source is** [call]: a lamp's position is the **centre of the box's front face** while a box is fitted; the body is drawn
behind it (`depthCm` back along the axis). The meter, bounce pass, plan, shadow and "Distance to subject" all measure from the face, as a
gaffer measures. A converted soft box therefore stays exactly where it was.

All functions take the resolved soft box and its lamp; the renderer (src/engine), the meter (src/core/light/meter.ts), the bounce pass
(src/core/light/bounce.ts) and the plan (src/ui/plan/PlanOverlay.tsx) call them, never their own copies.

1. **Output factor** — the share of the lamp's lumens leaving the front:
   `interiorFactor(reflectiveEfficiency) × innerTransmission × frontTransmission × gridTransmission`.
   - Diffusion layers: at `diffusionStrength` 1 the inner baffle loses ½ stop, the front 1 stop (typical figures); loss scales linearly in
     stops with strength; a layer that is off loses nothing.
   - Interior: light reaching the front after the reflector and walls, a function of `reflectiveEfficiency` and the box's depth-to-opening
     ratio (deeper box, more bounces). The function and its constants are the builder's, documented with their source.
   - Grid: transmission is the share of the (post-diffusion) cosine distribution inside the grid's cut-off, plus `(1 − spillControl)` of
     what is outside it (see 3). On-axis luminance is not raised: a grid only removes light.
2. **Effective emitting face** (drives the area light's size, the shadow blur and the face's look):
   - Shape area: rectangle/square/strip `w·h`; octagon the regular octagon in `w×h` (0.828·w·h); parabolic the ellipse (π/4·w·h). The area
     light is a rectangle of that area with the box's aspect, rolled by `rollDeg`.
   - Uniformity `u` in (0, 1]: exactly 1 with both diffusion layers on at full strength, whatever the interior [call]; below that it
     falls with less diffusion, and falls faster with a silver interior than a white one (a hot spot from the lamp). The area light's size is scaled by `√u` and its luminance raised so the flux is kept: a less diffused box is a
     smaller, brighter source, so harder light — the physical reason diffusion softens. The drawn face shows the same hot spot.
3. **Angular profile** — the luminance seen at angle θ from the box's axis: cosine (Lambertian); with a grid, full inside the cut-off
   (`gridDeg / 2`, with a short soft edge from the cell geometry), and `(1 − spillControl)` of it outside. A parabolic box without front
   diffusion narrows the profile by its depth-to-opening geometry. One function, `softboxProfile(cosθ, box)`.
4. **Distance**: nothing special — a real area source already gives the near-field flattening and the far-field inverse square, and its
   apparent size falls with distance.
5. **Shadow** (when the lamp casts): the proxy of the frame pattern — a hidden spot behind the face carries `FRAME_SPOT_SHARE` of the
   flux, the area light the rest — whose shadow is filtered by **PCSS** with the light's **effective face size** (2) as the source size.
   The penumbra at a pixel is `sourceSize × (dReceiver − dBlocker) / dBlocker`, measured from the face. Larger or closer box → softer
   shadow; diffusion off (smaller face) → harder; contact points stay sharp. The proxy's position behind the face is chosen so its cone
   covers the face's beam; the PCSS distances are measured from the face plane, not the proxy.
6. **Lamp under the box**: while a soft box is fitted and on, the lamp's own beam (cone, edge) is not used; its values are kept for when the
   box is turned off or removed. Turned off, the lamp is bare.

## Rendering (src/engine)

- `LightObject` renders a `mono`/`spot` lamp with an enabled soft box as: a `RectAreaLight` (size, roll, luminance from 1–3), the shadow
  proxy spot (5), and the box body (below). Without one, as today (a `mono` as a spot).
- **Angular mask in the shader** (`src/engine/areaLightMask.ts`): three.js's rect-area shading is patched (a `ShaderChunk` override applied
  once, like `RectAreaLightUniformsLib.init()`) to multiply each rect light's contribution by `softboxProfile`'s cut-off term, with per-light
  uniforms (cut-off cosine, edge, spill). Lights without a grid pass 1. A test renders a lit plane and checks the falloff outside the cut-off.
- **PCSS** (`src/engine/pcss.ts`): one patch of three.js's shadow-map sampling (the `shadowmap_pars_fragment` chunk), applied once, for
  lights that carry a source size (soft boxes; diffusion frames' proxies also get it, with the frame's size, which lifts their 4° cap).
  Lights without a source size (a bare Fresnel, a monolight, the sun, bulbs) keep today's PCF. Sample counts come from the quality tier
  (new fields in `QUALITY_TIERS`: blocker-search and filter samples, lowest on Low) so the iPad keeps its frame rate; the penumbra is clamped
  to what the tier's filter can cover, stated as a known limitation. A pixel test checks the penumbra widens with box size and with the
  occluder-to-floor distance.
- **The box body** (when `showBody`; a "Show box in picture" toggle in Dimensions): the shape outline extruded by `depthCm`, black outside, with the front face drawn at the face's luminance and hot spot
  (2). Seen in both views and by the camera (a box in frame is in the picture); casts no shadow, is not metered, is picked as its lamp.
- The editor helper outline of a box is its front face outline.

## Meter, bounce, plan

- **Meter** (`TargetReading`): reads the lamp's lux at its target through the soft box model (output, face, profile), so the reading and the
  render agree (existing e2e: luminance at a world point vs the meter, within the existing tolerance).
- **Bounce**: a soft-boxed lamp is a bounce input with its face, flux and profile (today `softbox` lights are a cosine source in
  `bounce.ts`); frames in front of it keep working (the box is measured as its face, not a point at its centre where the code allows).
- **Plan**: the lamp's symbol with the box's outline (width, roll) in front of it; its beam drawn as today's soft-box half disc, narrowed to
  the grid's angle when a grid is on, labelled with the angle as beams are now.

## Settings (UX)

In the lamp's settings (drawer / bottom sheet), for a `mono` or Fresnel:

- A **Modifier** section. With none: "Add modifier", listing the modifier types (Soft box now). With one: its name, an **On** toggle,
  **Replace** (pick another type; the current one is replaced in one undo step), **Reset to defaults**, **Remove** (says what it did, with
  Undo, as deletes do).
- The soft box's groups, in order, each a titled group:
  - **Shape** — segmented: Rectangle, Square, Octagonal, Strip, Parabolic.
  - **Dimensions** — Width, Height, Depth sliders (cm); Keep aspect ratio toggle.
  - **Diffusion** — Front diffusion and Inner diffusion toggles; Diffusion strength slider (%).
  - **Interior** — segmented Silver / White; Reflective efficiency slider (%).
  - **Light control** — Honeycomb grid toggle; Grid angle segmented 20°/30°/40°/50° (disabled without a grid); Spill control slider (%).
  - **Position** — Distance to subject (slider; moves the lamp along its aim line, keeping its aim; disabled when the lamp is free),
    Rotation 0–360° (the box's roll on its axis), Tilt −90°…+90° (aimed: swings the lamp up or down around its subject at the same
    distance, so it stays aimed; free: pitches the lamp). Distance and Tilt edit the lamp, not the box.
- Read-outs under the groups: **Light leaving the box** (lumens and stops lost against the bare lamp) and **Apparent size at subject** (°).
- Live preview: the scene updates while a slider is dragged, as other light settings do; each finished change is one undo step.
- While a box is on, the lamp's Cone angle and Edge softness are hidden (they return when it is off or removed).
- A lamp's shadow controls apply to it with or without a box ("Soft boxes do not cast shadows" goes).

**Add ring (Light)**: "Monolight" is added; "Large soft box" stays, now adding a Monolight with a rectangle soft box (90×120 cm) fitted;
"Small LED panel" adds a `panel`. The rings-add-only list (docs/superpowers/specs/2026-12-10-rings-add-only-design.md, rule 1) is updated.

## Extensibility

`src/core/light/modifiers/` holds one module per modifier kind, each exporting its schema, defaults, `outputFactor`, `emittingFace` (or
none, for snoots and barn doors, which only cut the lamp's beam), `profile`, and a plan outline. A registry maps `kind` to its module; the
renderer, meter, bounce pass, plan and settings panel look modifiers up there, and the settings panel takes a per-kind component. Adding an
umbrella is a new module, a schema member and a settings component, with no change to the soft box.

## Testing

- Unit: each simulation function (output factor at defaults and at the limits; diffusion off → smaller face, same flux; grid transmission;
  apparent size and shadow radius vs distance and size; profile cut-off), schema refinements, defaults per shape, Reset.
- Migration: a v9 scene with each preset converts to v10; the converted soft box's lux at its target matches v9 within 0.1 stop; shot
  overrides of `width`/`height` on an old soft box become `modifier` overrides.
- Browser (e2e): add a Large soft box; resize it and move it closer → the measured shadow edge on the floor widens; grid on → luminance
  outside the cut-off drops by the spill setting; diffusion off → shadow edge narrows; the meter agrees with the render; Remove + Undo.
- Run policy as usual (e2e:changed per change, e2e:quick before commit, full per task).

## Left to the builder

- The interior and uniformity functions and their constants (sourced, documented, tested), within the shapes above.
- The angular mask's and PCSS's shader integration details, as long as each is one patch, applied once, and tested by pixels; the PCSS
  sample counts per tier, within the iPad frame budget.
- The `mono` reflector's default cone, edge and output (a typical 300 W-class COB monolight with a standard 55° reflector is the guide).
- Plan drawing details within the rules above.

## Open (for the owner)

- None. Settled after the builder check: soft shadows by PCSS (owner). The builder's other questions were settled as calls, marked
  [call]: the source is the front face; `u` is 1 at full diffusion whatever the interior; out-of-range old soft boxes stay panels;
  converted boxes hide their body.
