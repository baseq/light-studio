import { MIN_SCALE } from '../math/snap';
import type { PropShape, SceneDocument, Transform, Vec3 } from '../schema/types';
import { rotateVector } from './aim';
import { parentToWorld, worldToParent } from './world';

/** An object's box in its own space before its scale: a unit primitive's, or a model's as its file loaded (size-in-metres design). */
export type LocalBox = { min: Vec3; max: Vec3 };

const UNIT: LocalBox = Object.freeze({ min: { x: -0.5, y: -0.5, z: -0.5 }, max: { x: 0.5, y: 0.5, z: 0.5 } });
/** A plane is a 1 x 1 m sheet in its own X-Y: no depth. */
const PLANE: LocalBox = Object.freeze({ min: { x: -0.5, y: -0.5, z: 0 }, max: { x: 0.5, y: 0.5, z: 0 } });

export function propLocalBox(shape: PropShape): LocalBox {
  return shape === 'plane' ? PLANE : UNIT;
}

/**
 * Whether the box can size anything: finite, with some extent. A model file of only empties, lights or cameras measures empty (min
 * +Infinity, max -Infinity): it shows no size and is not kept on its bottom.
 */
export function hasSize(box: LocalBox): boolean {
  const axes = ['x', 'y', 'z'] as const;
  return axes.every((a) => Number.isFinite(box.min[a]) && Number.isFinite(box.max[a])) && axes.some((a) => box.max[a] > box.min[a]);
}

/** The size in metres along the object's own axes: its local box times its scale. */
export function sizeOf(box: LocalBox, scale: Vec3): Vec3 {
  return { x: (box.max.x - box.min.x) * scale.x, y: (box.max.y - box.min.y) * scale.y, z: (box.max.z - box.min.z) * scale.z };
}

/** The scale that gives `metres` along `axis` (rule 4): null for a non-finite size, an axis with no extent, or below `MIN_SCALE`. */
export function scaleForSize(box: LocalBox, axis: 'x' | 'y' | 'z', metres: number): number | null {
  const extent = box.max[axis] - box.min[axis];
  if (!Number.isFinite(metres) || extent <= 0) return null;
  const s = metres / extent;
  return s < MIN_SCALE ? null : s;
}

/** The lowest world height of the object's box (its 8 corners under `t`, then its parents'). */
export function lowestWorldY(doc: SceneDocument, shotId: string | null, parentId: string | null, t: Transform, box: LocalBox): number {
  let lowest = Infinity;
  for (const x of [box.min.x, box.max.x])
    for (const y of [box.min.y, box.max.y])
      for (const z of [box.min.z, box.max.z]) {
        const r = rotateVector(t.rotation, { x: x * t.scale.x, y: y * t.scale.y, z: z * t.scale.z });
        const w = parentToWorld(doc, shotId, parentId, { x: r.x + t.position.x, y: r.y + t.position.y, z: r.z + t.position.z });
        lowest = Math.min(lowest, w.y);
      }
  return lowest;
}

/**
 * `after` moved straight up or down in the world so its lowest point is as high as `before`'s (rule 2): an object resized on the floor stays
 * on the floor, on a table on the table. Its origin's world X and Z do not change.
 */
export function keepBottom(doc: SceneDocument, shotId: string | null, parentId: string | null, before: Transform, after: Transform, box: LocalBox): Transform {
  if (!hasSize(box)) return after;
  const dy = lowestWorldY(doc, shotId, parentId, before, box) - lowestWorldY(doc, shotId, parentId, after, box);
  if (dy === 0 || !Number.isFinite(dy)) return after;
  const w = parentToWorld(doc, shotId, parentId, after.position);
  return { ...after, position: worldToParent(doc, shotId, parentId, { x: w.x, y: w.y + dy, z: w.z }) };
}
