import type { Bounds, Quat, Vec3 } from '../schema/types';

/** How far away the floor may be met by the view ray before the view counts as looking at the horizon (metres). */
const MAX_FLOOR_DISTANCE = 50;
/** Where a ball goes when the view does not meet the floor: this far ahead of the camera, on the floor (metres). */
const AHEAD = 3;

/**
 * Where a ball of `radius` rests on the floor (y = 0) in view of a camera at `position` looking along `direction` (any length): its
 * centre one radius above the point where the view ray meets the floor. When the ray does not meet the floor within 50 m (the camera
 * looks at or above the horizon), the floor point is 3 m ahead of the camera along the horizontal part of the view, or the origin when
 * the view has no horizontal part.
 */
export function floorPointInView(position: Vec3, direction: Vec3, radius: number): Vec3 {
  const length = Math.hypot(direction.x, direction.y, direction.z);
  if (length > 0) {
    const d = { x: direction.x / length, y: direction.y / length, z: direction.z / length };
    // The distance along the ray to the floor, for a ray that goes down to it.
    const t = d.y < 0 ? position.y / -d.y : -1;
    if (t >= 0 && t <= MAX_FLOOR_DISTANCE) return { x: position.x + d.x * t, y: radius, z: position.z + d.z * t };
  }
  const horizontal = Math.hypot(direction.x, direction.z);
  if (horizontal === 0) return { x: 0, y: radius, z: 0 };
  return { x: position.x + (direction.x / horizontal) * AHEAD, y: radius, z: position.z + (direction.z / horizontal) * AHEAD };
}

/** An axis-aligned box in world space. */
export type Box = { min: Vec3; max: Vec3 };

/** How far a moved ball steps toward the camera, how many steps it takes at most, and how clear of every box it must end. */
const STEP = 0.25;
const MAX_STEPS = 40;
const CLEARANCE = 0.1;

/** The distance from a point to a box: 0 inside it. */
function distanceToBox(p: Vec3, b: Box): number {
  const dx = Math.max(b.min.x - p.x, 0, p.x - b.max.x);
  const dy = Math.max(b.min.y - p.y, 0, p.y - b.max.y);
  const dz = Math.max(b.min.z - p.z, 0, p.z - b.max.z);
  return Math.hypot(dx, dy, dz);
}

/**
 * Where a ball of `radius` placed at `start` goes so that it is not hidden inside an object: unchanged when its sphere clears every box by
 * at least 0.1 m, else moved along the horizontal part of `toward` (the direction to the camera; +X when that has no horizontal part) in
 * steps of 0.25 m until it does, for at most 40 steps (10 m), where it stays if it never clears.
 */
export function clearOfBoxes(start: Vec3, toward: Vec3, radius: number, boxes: readonly Box[]): Vec3 {
  const horizontal = Math.hypot(toward.x, toward.z);
  const d = horizontal === 0 ? { x: 1, z: 0 } : { x: toward.x / horizontal, z: toward.z / horizontal };
  const at = (step: number): Vec3 => (step === 0 ? start : { x: start.x + d.x * STEP * step, y: start.y, z: start.z + d.z * STEP * step });
  const clear = (p: Vec3) => boxes.every((b) => distanceToBox(p, b) >= radius + CLEARANCE);
  for (let step = 0; step < MAX_STEPS; step++) if (clear(at(step))) return at(step);
  return at(MAX_STEPS);
}

/** Within this horizontal distance of the target a camera cannot be aimed at it; it faces the way the editor camera faces instead (metres). */
const MIN_AIM_DISTANCE = 0.5;

/**
 * The orientation of a camera at `position` whose -Z axis points at `target` (pitch included), with no roll: +X stays horizontal and +Y
 * has a non-negative world Y component (a yaw about Y, then a pitch about X). When the camera is within 0.5 m of `target` horizontally it
 * cannot be aimed at it sensibly (straight up or down at it); it is then level and takes the horizontal direction of `facing` (the editor
 * camera's view direction), and when that has no horizontal part either, the identity (looking along -Z).
 */
export function aimAtTarget(position: Vec3, target: Vec3, facing: Vec3): Quat {
  const dx = target.x - position.x;
  const dy = target.y - position.y;
  const dz = target.z - position.z;
  const horizontal = Math.hypot(dx, dz);
  let aim = { x: dx, y: dy, z: dz };
  if (horizontal < MIN_AIM_DISTANCE) aim = { x: facing.x, y: 0, z: facing.z };
  const flat = Math.hypot(aim.x, aim.z);
  if (flat === 0) return { x: 0, y: 0, z: 0, w: 1 };
  // A yaw of `yaw` about +Y takes -Z to (-sin yaw, 0, -cos yaw); a pitch of `pitch` about +X then lifts it by `pitch` above the horizon.
  const yaw = Math.atan2(-aim.x, -aim.z);
  const pitch = Math.atan2(aim.y, flat);
  const [sy, cy, sp, cp] = [Math.sin(yaw / 2), Math.cos(yaw / 2), Math.sin(pitch / 2), Math.cos(pitch / 2)];
  // The product of the two rotations, yaw first in the world.
  return { x: cy * sp, y: sy * cp, z: -sy * sp, w: cy * cp };
}

/** How close another camera may be to a new one, how far a new one steps aside, how many steps it takes, and how far it rises per attempt after that (metres). */
const CAMERA_CLEARANCE = 0.5;
const CAMERA_SIDESTEP = 0.75;
const CAMERA_MAX_STEPS = 8;
const CAMERA_LIFT = 0.3;

/**
 * Where a new camera goes so that it does not sit on an existing one: `start` when no camera in `existing` is within 0.5 m of it (3-D
 * distance), else the first of `start` + k * 0.75 m along `right` (horizontal), k = 1 to 8, that is clear; when all of those are taken, the
 * eighth one raised by 0.3 m per further attempt until it is clear. The result is always at least 0.5 m from every camera in `existing`.
 */
export function freeCameraPosition(start: Vec3, right: { x: number; z: number }, existing: readonly Vec3[]): Vec3 {
  const free = (p: Vec3) => existing.every((c) => Math.hypot(c.x - p.x, c.y - p.y, c.z - p.z) >= CAMERA_CLEARANCE);
  const aside = (k: number): Vec3 => ({ x: start.x + right.x * CAMERA_SIDESTEP * k, y: start.y, z: start.z + right.z * CAMERA_SIDESTEP * k });
  for (let k = 0; k <= CAMERA_MAX_STEPS; k++) if (free(aside(k))) return aside(k);
  const last = aside(CAMERA_MAX_STEPS);
  // Each camera blocks at most four levels 0.3 m apart, so a free level exists within 4 * n + 1 attempts.
  for (let j = 1; j <= 4 * existing.length + 1; j++) {
    const p = { ...last, y: last.y + CAMERA_LIFT * j };
    if (free(p)) return p;
  }
  return { ...last, y: last.y + CAMERA_LIFT * (4 * existing.length + 2) };
}

/** A new camera's height, its distance from the subject (held to this range), and how far round it each further camera is turned. */
export const NEW_CAMERA_HEIGHT_M = 1.6;
const SUBJECT_DISTANCE = { min: 2.5, max: 6 };
const ROUND_STEP_RAD = Math.PI / 6;
/** The share of the editor camera's distance from the subject a new camera stands at: in front of the eye, so it is seen. */
const EYE_SHARE = 0.6;
/** Closer to the subject than 2.5 / 0.6 m, the eye would have the camera behind it at 2.5 m: it stands at this share of the eye's distance. */
const NEAR_EYE_SHARE = 0.8;

/** Whether the segment from `a` to `b` passes through the box (the slab method). */
function segmentHitsBox(a: Vec3, b: Vec3, box: Box): boolean {
  let t0 = 0;
  let t1 = 1;
  for (const k of ['x', 'y', 'z'] as const) {
    const d = b[k] - a[k];
    if (d === 0) {
      if (a[k] < box.min[k] || a[k] > box.max[k]) return false;
      continue;
    }
    const near = (box.min[k] - a[k]) / d;
    const far = (box.max[k] - a[k]) / d;
    t0 = Math.max(t0, Math.min(near, far));
    t1 = Math.min(t1, Math.max(near, far));
    if (t0 > t1) return false;
  }
  return true;
}
/** How clear of props and models (a ball of this radius) and how far inside the bounds a new camera stands (metres). */
const PROP_CLEARANCE = 0.3;
const BOUNDS_INSET = 0.3;

/**
 * Where a new camera goes round its subject (camera-placement design, rules 2, 3 and 6): on the floor-level line from `subject` toward the
 * editor camera (`eye`; back along the view's heading when the eye is straight above it), at 60% of the eye's horizontal distance held to
 * 2.5-6 m (in front of the eye, so the new camera is in view; an eye nearer than that has it at 0.8 of its distance), 1.6 m up; when that spot is within 0.5 m of a camera in `existing`, inside a prop or model (0.3 m clear) or outside the bounds
 * (0.3 m in), or with a wall between it and the subject, the same circle turned 30, -30, 60, -60 ... degrees to the view's left, then right
 * (left first: a camera just added is selected and its drawer opens on the right in landscape). Null when no spot on the circle is free.
 */
export function cameraAroundSubject(subject: Vec3, eye: Vec3, viewDirection: Vec3, existing: readonly Vec3[], boxes: readonly (Box & { kind?: string })[], bounds: Bounds): Vec3 | null {
  let ux = eye.x - subject.x;
  let uz = eye.z - subject.z;
  let flat = Math.hypot(ux, uz);
  // An eye straight above the subject sees a camera 2.5 m out; one close to it at eye level would not, behind it: then 0.8 of its distance.
  const above = flat < MIN_AIM_DISTANCE;
  const least = above ? SUBJECT_DISTANCE.min : Math.min(SUBJECT_DISTANCE.min, flat * NEAR_EYE_SHARE);
  if (above) {
    const h = Math.hypot(viewDirection.x, viewDirection.z);
    if (h === 0) return null;
    [ux, uz] = [-viewDirection.x / h, -viewDirection.z / h];
  } else [ux, uz] = [ux / flat, uz / flat];
  // Well in front of the eye, so the new camera is in view: 60% of the eye's distance, held to 2.5-6 m.
  flat = Math.min(SUBJECT_DISTANCE.max, Math.max(least, flat * EYE_SHARE));
  // The view's right, seen from the eye looking back at the subject: the subject-to-eye direction turned a quarter turn.
  const [rx, rz] = [uz, -ux];
  const halfW = bounds.width / 2 - BOUNDS_INSET;
  const halfD = bounds.depth / 2 - BOUNDS_INSET;
  const free = (p: Vec3) =>
    Math.abs(p.x) <= halfW &&
    Math.abs(p.z) <= halfD &&
    existing.every((c) => Math.hypot(c.x - p.x, c.y - p.y, c.z - p.z) >= CAMERA_CLEARANCE) &&
    boxes.every((b) => distanceToBox(p, b) >= PROP_CLEARANCE) &&
    // A wall between it and the subject would fill its first frame.
    boxes.every((b) => b.kind !== 'wall' || !segmentHitsBox(p, subject, b));
  const steps = Math.round(Math.PI / ROUND_STEP_RAD);
  for (let k = 0; k <= steps; k++) {
    // The view's left first: a camera just added is selected, and its drawer opens on the right in landscape.
    for (const sign of k === 0 || k === steps ? [1] : [-1, 1]) {
      const a = sign * k * ROUND_STEP_RAD;
      const [c, s] = [Math.cos(a), Math.sin(a)];
      const p = { x: subject.x + (ux * c + rx * s) * flat, y: NEW_CAMERA_HEIGHT_M, z: subject.z + (uz * c + rz * s) * flat };
      if (free(p)) return p;
    }
  }
  return null;
}
