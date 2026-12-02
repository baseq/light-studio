# Live Fields Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans.

**Goal:** Drawer fields follow drags, show sensible rounding, and Auto ISO picks real ISO values.
**Spec:** `docs/superpowers/specs/2026-12-02-live-fields-design.md`

## Global Constraints
- Third-stop ISO list exactly as the spec; snapping nearest in log2. Metres 2 dp, degrees 1 dp. LF endings; one Playwright at a time.

## Review Focus
1. A drag of an object that is not selected (plan drags can move any object): the drawer shows the selection, unaffected. → unit test.
2. A child object: the live values are in its parent's space, like the saved ones. → covered by reading the object's local transform.
3. Rounding a value that is exactly between (e.g. 0.125 m shown as 0.13 or 0.12): display only. → unit test of format.
4. Auto ISO at the clamp ends (50, 25600) still reports the clamp note. → unit test.
5. Release: the field shows the committed value, not a stale live one. → unit test.

### Task 1: Real ISO values
`src/core/optics/exposure.ts`: `THIRD_STOP_ISOS`, `nearestRealIso(iso)`; `autoIso` returns a real ISO. Tests in `exposure.test.ts`; e2e that asserted exact 18% adjusted to within 1/6 stop.

### Task 2: Rounding
`src/ui/InspectorPanel.tsx` (Rotation 1 dp; Position 2 dp through SliderField's number field `format`), `src/ui/SizeFields.tsx` (2 dp). Tests in `InspectorPanel.test.tsx`.

### Task 3: Live fields during a drag
`src/ui/useLiveTransform.ts`: `useLiveTransform(id, saved: Transform): Transform` — the registered object's local transform while `dragReadout` is set and the object is registered, else `saved`. Used by Position, Rotation and Size. Tests: `useLiveTransform.test.tsx`; e2e "the drawer's Position X follows a gizmo drag while the pointer is down".
