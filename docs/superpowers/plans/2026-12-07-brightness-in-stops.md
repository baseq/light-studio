# Brightness in stops Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Stop buttons, a stops note while dragging Output, and an incident reading (lux, f-stop) at a light's target.

**Architecture:** Pure maths in `src/core/light/meter.ts`; `bindGestureInput` gains begin/end callbacks so `SliderField` can show a note
during a drag; `LightSection` adds the buttons and the reading.

**Tech Stack:** React 19, zustand, vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-07-brightness-in-stops-design.md`

## Global Constraints

- Lumens (lux for a sun) stay the stored unit; no schema change.
- C = 12.5 · π / 0.18. Thirds named " ⅓" / " ⅔"; minus sign "−" (U+2212).
- Repo is LF.

## Review Focus

- A light at its target (distance 0) or a target behind a spot: reading 0 lux, no f-stop, no NaN.
- A stop button at the range's end: held to 1 (0.01 for a sun) .. MAX_OUTPUT, no history entry when nothing changes.
- A light inside a parent: position and target are taken to the world before measuring.
- A read-only tab: buttons disabled.
- A shot that overrides the camera's ISO: the reading uses the shot's value.

### Task 1: meter maths

**Files:** Create `src/core/light/meter.ts`, `src/core/light/meter.test.ts`.

**Produces:**
- `METER_C: number`
- `meterLux(light: BounceLight, at: Vec3): number` — lux at `at` from a meter facing the light, after the gel (sun: intensity × gel factor).
- `fNumberFor(lux: number, iso: number, shutterS: number, ndStops: number): number | null` — null for lux ≤ 0 or non-finite.
- `fStopLabel(n: number): string` — "f/4", "f/4 ⅓", "f/5.6 ⅔", "under f/1", "over f/128".
- `stopsLabel(stops: number): string` — nearest third: "0 stops", "+1 stop", "−⅓ stop", "−2⅓ stops", "+1⅔ stops".

Tests: a point light of L lumens at 2 m gives L/(4π)/4 lux; the renderer agreement (E lux, N from `fNumberFor`, `cameraEv100(N,t,ISO,nd)`
equals log2(0.18·E/π·8)); f/4 at exactly 2^4 stops from f/1; f/4.49 → "f/4 ⅓"; the gel factor applies; distance 0 → 0.

- [ ] Write tests, watch them fail, implement, pass, commit `feat(light): an incident meter reading in lux and f-stops`.

### Task 2: stops note while dragging

**Files:** Modify `src/ui/gestureInput.ts`, `src/ui/SliderField.tsx`; test `src/ui/SliderField.test.tsx`.

**Produces:** `bindGestureInput(el, onValue, hooks?: { onBegin?(): void; onEnd?(): void })`; `SliderField` prop
`dragNote?: (from: number, now: number) => string`, shown in an `<output aria-label="<label> change">` while a drag is open.

Test: input events show the note relative to the value at the first input; change ends it (note gone).

- [ ] Test, fail, implement, pass, commit `feat(fields): a slider can show a note while it is dragged`.

### Task 3: Light drawer

**Files:** Modify `src/ui/LightSection.tsx`; test `src/ui/LightSection.test.tsx`; e2e `e2e/lightStops.spec.ts`; review doc status.

Buttons commit `intensity × 2^s` clamped to [min, MAX_OUTPUT] (skip when equal). Output gets `dragNote={(a,b) => stopsLabel(log2(b/a))}`.
Reading: world light position and target via `parentToWorld(doc, shot, node.parentId, …)`, direction toward the target; camera from
`viewCameraOf(doc, shot, selectedId)` resolved with `resolveNode`.

Tests: +1 stop doubles; −⅓ from 1 lumen stays at 1 (no change); read-only disables; a point light 2 m from its target shows the lux and the
f-stop for the scene's camera with its settings named; no camera → lux and the hint; unaimed point light → no reading; sun → its lux.
e2e: select a light from the Light ring, press +1 stop, the stored intensity doubles and "At target" shows an f-stop.

- [ ] Tests, fail, implement, pass, e2e:changed, e2e:quick, commit `feat(light): stop buttons, a stops note and an f-stop at the target`.
