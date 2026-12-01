import { minFocusM } from '../optics/lens';
import type { Quat, Transform, Vec3 } from '../schema/types';

// Aiming lights and cameras at a target point (M3 spec 7.6). A node looks along its local -Z; an aimed node's orientation is derived from
// its position and its target: a yaw about +Y, then a pitch about the turned +X, and no roll (its +X stays level, its +Y points up).
// Yaw as the plan measures it (src/core/view/plan.ts `yawFromHandle`): 0 faces -Z (north), -pi/2 faces +X (east).

/** A target nearer than this (metres) has no direction: the previous yaw is kept, level. */
export const MIN_AIM_DISTANCE_M = 0.001;
/** A target within this angle (degrees) of straight up or down is aimed at with the previous yaw, pitched this far from level instead. */
export const VERTICAL_LIMIT_DEG = 0.5;
export const MAX_PITCH_DEG = 90 - VERTICAL_LIMIT_DEG;
/** The height a default target is given (eye height, metres), and how far ahead it is put on an empty floor. */
export const DEFAULT_TARGET_HEIGHT_M = 1.6;
export const DEFAULT_TARGET_AHEAD_M = 3;

const DEG = Math.PI / 180;

/** The rotation of a yaw about +Y followed by a pitch about the turned +X (pitch > 0 looks up). */
export function yawPitchRotation(yaw: number, pitch: number): Quat {
  const [sy, cy, sp, cp] = [Math.sin(yaw / 2), Math.cos(yaw / 2), Math.sin(pitch / 2), Math.cos(pitch / 2)];
  return { x: cy * sp, y: sy * cp, z: -sy * sp, w: cy * cp };
}

/** `v` turned by the unit quaternion `q`. */
export function rotateVector(q: Quat, v: Vec3): Vec3 {
  // v' = v + 2w (u x v) + 2 u x (u x v), u = (x, y, z).
  const tx = 2 * (q.y * v.z - q.z * v.y);
  const ty = 2 * (q.z * v.x - q.x * v.z);
  const tz = 2 * (q.x * v.y - q.y * v.x);
  return {
    x: v.x + q.w * tx + (q.y * tz - q.z * ty),
    y: v.y + q.w * ty + (q.z * tx - q.x * tz),
    z: v.z + q.w * tz + (q.x * ty - q.y * tx),
  };
}

/** The direction a rotation makes a node look along (its local -Z turned). */
export function forwardOf(q: Quat): Vec3 {
  return rotateVector(q, { x: 0, y: 0, z: -1 });
}

/**
 * The yaw a rotation faces on the floor: its forward direction seen from above; for one looking straight up or down, its +Y seen from
 * above (the top of a light aimed at the floor), as the plan draws its heading.
 */
export function yawOfRotation(q: Quat): number {
  let d = forwardOf(q);
  if (Math.hypot(d.x, d.z) < 1e-9) d = rotateVector(q, { x: 0, y: 1, z: 0 });
  if (Math.hypot(d.x, d.z) < 1e-12) return 0;
  return Math.atan2(-d.x, -d.z);
}

/**
 * The orientation of a node at `position` aimed at `target`: its -Z points at the target, with no roll (+X level, +Y up). A target closer
 * than 1 mm keeps `fallbackYaw` (the node's previous yaw), level; a target within 0.5 degrees of straight up or down keeps `fallbackYaw`
 * too and is pitched +-89.5 degrees, so the orientation is always finite and never flips.
 */
export function aimRotation(position: Vec3, target: Vec3, fallbackYaw = 0): Quat {
  const dx = target.x - position.x;
  const dy = target.y - position.y;
  const dz = target.z - position.z;
  const flat = Math.hypot(dx, dz);
  const distance = Math.hypot(flat, dy);
  if (!(distance >= MIN_AIM_DISTANCE_M)) return yawPitchRotation(fallbackYaw, 0);
  const pitch = Math.atan2(dy, flat);
  if (Math.abs(pitch) > MAX_PITCH_DEG * DEG) return yawPitchRotation(fallbackYaw, Math.sign(dy) * MAX_PITCH_DEG * DEG);
  return yawPitchRotation(Math.atan2(-dx, -dz), pitch);
}

/**
 * Where a light or camera added at `at` (a floor point, or where it stands) aims first (aim-lock design 2026-12-01, rule 6): its subject's
 * centre on the floor, at the subject's top but no higher than 1.6 m (a table's top, a standing actor's face height); 1.6 m when the top is
 * not known. The subject is `preferredId` (the selection) when it names one of `objects`, else the object nearest to `at` (measured on the
 * floor). Walls (`kind` 'wall') are never the subject: the middle of a wall is not what a light added beside it is for. On an empty floor,
 * 3 m along `facingYaw` (the way it faces when added) at 1.6 m.
 */
export function defaultTarget(at: Vec3, objects: readonly { id?: string; centre: Vec3; top?: number; kind?: string }[], facingYaw: number, { preferredId = null }: { preferredId?: string | null } = {}): Vec3 {
  const subjects = objects.filter((o) => o.kind !== 'wall');
  let best = (preferredId !== null && subjects.find((o) => o.id === preferredId)) || null;
  let bestDistance = Infinity;
  if (!best) {
    for (const o of subjects) {
      const d = Math.hypot(o.centre.x - at.x, o.centre.z - at.z);
      if (d < bestDistance) {
        best = o;
        bestDistance = d;
      }
    }
  }
  if (best) return { x: best.centre.x, y: Math.min(best.top ?? DEFAULT_TARGET_HEIGHT_M, DEFAULT_TARGET_HEIGHT_M), z: best.centre.z };
  return { x: at.x - Math.sin(facingYaw) * DEFAULT_TARGET_AHEAD_M, y: DEFAULT_TARGET_HEIGHT_M, z: at.z - Math.cos(facingYaw) * DEFAULT_TARGET_AHEAD_M };
}

/**
 * The point `distance` (3 m by default) ahead of a node along the way it points, tilt included: what "Aim" gives a free light or camera
 * (aim-lock design, rule 11). Shorten `distance` with `reachInBounds` so the point is inside the bounds and the direction is kept.
 */
export function targetAhead(position: Vec3, rotation: Quat, distance = DEFAULT_TARGET_AHEAD_M): Vec3 {
  const f = forwardOf(rotation);
  return { x: position.x + f.x * distance, y: position.y + f.y * distance, z: position.z + f.z * distance };
}

/** How far below level the line from `position` to `target` points, in degrees (negative: above level); 0 for coincident points. */
export function tiltDegrees(position: Vec3, target: Vec3): number {
  const flat = Math.hypot(target.x - position.x, target.z - position.z);
  const dy = target.y - position.y;
  if (flat === 0 && dy === 0) return 0;
  return Math.atan2(-dy, flat) / DEG;
}

/** The distance between a node and its target (metres). */
export function distanceToTarget(position: Vec3, target: Vec3): number {
  return Math.hypot(target.x - position.x, target.y - position.y, target.z - position.z);
}

/**
 * The focus distance that puts a camera's focus on `target`: its distance along the optical axis (the camera's -Z), not the straight
 * line, never closer than the lens can focus (`minFocusM` of `focalLength`, and the field's 0.1 m) nor beyond the field's 1000 m.
 */
export function focusDistanceToTarget(cameraTransform: Transform, target: Vec3, focalLength: number): number {
  const p = cameraTransform.position;
  const f = forwardOf(cameraTransform.rotation);
  const axial = (target.x - p.x) * f.x + (target.y - p.y) * f.y + (target.z - p.z) * f.z;
  return Math.min(FOCUS_MAX_M, Math.max(FOCUS_MIN_M, minFocusM(focalLength), axial));
}

/** The focus distance field's range (src/core/schema/types.ts). */
const FOCUS_MIN_M = 0.1;
const FOCUS_MAX_M = 1000;

/** Whether two rotations turn things the same way (q and -q are the same rotation), to `tolerance` in each component. */
export function sameRotation(a: Quat, b: Quat, tolerance = 1e-6): boolean {
  const close = (s: number) => Math.abs(a.x - s * b.x) <= tolerance && Math.abs(a.y - s * b.y) <= tolerance && Math.abs(a.z - s * b.z) <= tolerance && Math.abs(a.w - s * b.w) <= tolerance;
  return close(1) || close(-1);
}
