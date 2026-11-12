import type { Vec3 } from '../schema/types';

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
