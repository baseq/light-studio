# Camera Placement Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans.

**Goal:** New cameras land at a readable distance round the subject, each further one a second angle; the small plan frames the objects.

**Spec:** `docs/superpowers/specs/2026-12-01-camera-placement-design.md`

## Global Constraints

- Angles ±30° steps; distance 2.5–6 m; height 1.6 m; camera clearance 0.5 m; prop clearance 0.3 m; bounds inset 0.3 m; small-plan minimum 4 m.
- LF line endings; e2e one Playwright at a time; never touch port 5173.

## Review Focus

1. The editor eye straight above the subject (no horizontal direction): fall back to the view's heading. → unit test.
2. All circle spots blocked (small set, walls of props): falls back to today's placement, never throws. → unit test.
3. A selected object far from the view: the subject is the selection (rule 1). → unit test via `defaultTarget` (existing) + e2e.
4. Undo: one step per add (camera, active camera, aim). → existing tests.
5. The small plan: switching stage set → camera → set refits each time; Fit in each keeps its own framing. → e2e.

### Task 1: `cameraAroundSubject` in core

`src/core/scene/placement.ts`: `cameraAroundSubject(subject: Vec3, eye: Vec3, viewDirection: Vec3, existing: readonly Vec3[], boxes: readonly Box[], bounds: Bounds): Vec3 | null`.
Tests in `placement.test.ts`: first spot toward the eye at the held distance (2.5 floor, 6 ceiling); a camera on the first spot → +30° to the right; both ±30 taken → +60°; a prop on the spot → skipped; outside bounds → skipped; eye straight above → view heading; everything blocked → null.

### Task 2: wire into `addCamera`; small-plan framing; e2e and docs

`src/ui/actions.ts` (`newCameraTransform` returns the subject; `addCamera` aims at it), `src/engine/plan/PlanCamera.tsx` (+ restore `planFitBoxes`), tests `src/ui/addCamera.test.ts`, e2e `e2e/camera.spec.ts` ("two cameras added in a row are 30° apart round the table, 2.5-6 m from it, both looking at it"), `e2e/cameraStage.spec.ts` or plan spec for rule 8; manual check K13; review M6 status.
