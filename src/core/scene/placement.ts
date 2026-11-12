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
