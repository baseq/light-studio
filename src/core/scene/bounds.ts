import type { Bounds, FloorPoint, SceneDocument, SceneNode, Vec3 } from '../schema/types';
import { resolveNode } from './resolve';
import { MIN_AIM_DISTANCE_M } from './aim';
import { parentToWorld, worldToParent } from './world';

// The scene's boundaries (M3 Task 5b): a box centred on the origin, `width` along X, `depth` along Z and `height` up from the floor, in
// metres (see `BoundsSchema`). Every move keeps the moved object's position (a wall's ends, a target) inside it; a sun or moon, which stands
// far off in the sky, is exempt. A scene's bounds are chosen when it is created and can be changed later, never below what its content needs.

/** The sizes the bounds may have (metres). */
export const BOUNDS_LIMITS = Object.freeze({
  width: Object.freeze({ min: 2, max: 200 }),
  depth: Object.freeze({ min: 2, max: 200 }),
  height: Object.freeze({ min: 2, max: 50 }),
});

/** The bounds of a scene made any way but the New scene dialog: a sound stage, 20 x 20 m and 8 m high. */
export const DEFAULT_BOUNDS: Readonly<Bounds> = Object.freeze({ width: 20, depth: 20, height: 8 });

export type BoundsPresetId = 'small' | 'studio' | 'stage' | 'outdoor';

/** The sizes the New scene dialog offers, in order; the sound stage is the default. */
export const BOUNDS_PRESETS: readonly { id: BoundsPresetId; label: string; bounds: Readonly<Bounds> }[] = Object.freeze([
  { id: 'small', label: 'Small room', bounds: Object.freeze({ width: 6, depth: 6, height: 3 }) },
  { id: 'studio', label: 'Studio', bounds: Object.freeze({ width: 12, depth: 12, height: 6 }) },
  { id: 'stage', label: 'Sound stage', bounds: DEFAULT_BOUNDS },
  { id: 'outdoor', label: 'Outdoor', bounds: Object.freeze({ width: 100, depth: 100, height: 30 }) },
]);

export const BOUNDS_DIMENSIONS = ['width', 'depth', 'height'] as const;
export type BoundsDimension = (typeof BOUNDS_DIMENSIONS)[number];

/** The margin `fitBounds` leaves around the content, at each side and above (metres). */
const FIT_MARGIN_M = 1;
/** Float noise allowed before a size is rounded up to the next step (so 3 m stays 3 m). */
const ROUNDING_SLACK = 1e-9;

export type ContentExtent = { minX: number; maxX: number; minZ: number; maxZ: number; maxY: number };

/** A sun or moon stands far off in the sky: it is no content of the space. */
const inSky = (n: SceneNode) => n.kind === 'light' && n.lightType === 'sun';

/**
 * How far the scene's content reaches: every node's world position (as the base scene and every shot place it) and every wall's ends, and
 * up to the wall tops. Suns and moons and targets are left out. Null when there is nothing (an empty scene, or only a sun).
 */
export function contentExtent(doc: SceneDocument): ContentExtent | null {
  let e: ContentExtent | null = null;
  const add = (x: number, y: number, z: number) => {
    if (![x, y, z].every(Number.isFinite)) return;
    if (!e) e = { minX: x, maxX: x, minZ: z, maxZ: z, maxY: y };
    else e = { minX: Math.min(e.minX, x), maxX: Math.max(e.maxX, x), minZ: Math.min(e.minZ, z), maxZ: Math.max(e.maxZ, z), maxY: Math.max(e.maxY, y) };
  };
  for (const shotId of [null, ...Object.keys(doc.shots)]) {
    for (const id of Object.keys(doc.nodes)) {
      const n = resolveNode(doc, shotId, id);
      if (n.kind === 'wall') {
        add(n.start.x, n.height, n.start.z);
        add(n.end.x, n.height, n.end.z);
      } else if (!inSky(n)) {
        const p = parentToWorld(doc, shotId, n.parentId, n.transform.position);
        add(p.x, p.y, p.z);
      }
    }
  }
  return e;
}

const clampTo = (v: number, r: { min: number; max: number }) => Math.min(r.max, Math.max(r.min, v));

/**
 * Bounds that hold the scene's content: the default bounds, each size enlarged (about the origin, to a whole metre) until the content fits
 * with 1 m to spare at each side and above; within the limits. The migration to version 8 gives a scene these.
 */
export function fitBounds(doc: SceneDocument): Bounds {
  const e = contentExtent(doc);
  if (!e) return { ...DEFAULT_BOUNDS };
  const whole = (v: number) => Math.ceil(v - ROUNDING_SLACK);
  const width = whole(2 * (Math.max(Math.abs(e.minX), Math.abs(e.maxX)) + FIT_MARGIN_M));
  const depth = whole(2 * (Math.max(Math.abs(e.minZ), Math.abs(e.maxZ)) + FIT_MARGIN_M));
  const height = whole(e.maxY + FIT_MARGIN_M);
  return {
    width: clampTo(Math.max(DEFAULT_BOUNDS.width, width), BOUNDS_LIMITS.width),
    depth: clampTo(Math.max(DEFAULT_BOUNDS.depth, depth), BOUNDS_LIMITS.depth),
    height: clampTo(Math.max(DEFAULT_BOUNDS.height, height), BOUNDS_LIMITS.height),
  };
}

/**
 * The smallest bounds that still hold the scene's content (no margin), each size rounded up to 0.1 m and at least the limits' minimum:
 * bounds may not be made smaller than this.
 */
export function minBoundsFor(doc: SceneDocument): Bounds {
  const e = contentExtent(doc);
  const tenth = (v: number) => Math.ceil(v * 10 - ROUNDING_SLACK) / 10;
  const need = e
    ? { width: tenth(2 * Math.max(Math.abs(e.minX), Math.abs(e.maxX))), depth: tenth(2 * Math.max(Math.abs(e.minZ), Math.abs(e.maxZ))), height: tenth(e.maxY) }
    : { width: 0, depth: 0, height: 0 };
  return {
    width: Math.min(BOUNDS_LIMITS.width.max, Math.max(BOUNDS_LIMITS.width.min, need.width)),
    depth: Math.min(BOUNDS_LIMITS.depth.max, Math.max(BOUNDS_LIMITS.depth.min, need.depth)),
    height: Math.min(BOUNDS_LIMITS.height.max, Math.max(BOUNDS_LIMITS.height.min, need.height)),
  };
}

/** The nearest point to `p` inside the bounds: x within half the width, z within half the depth, y from the floor to the height. */
export function clampToBounds(p: Vec3, b: Bounds): Vec3 {
  return {
    x: Math.min(b.width / 2, Math.max(-b.width / 2, p.x)),
    y: Math.min(b.height, Math.max(0, p.y)),
    z: Math.min(b.depth / 2, Math.max(-b.depth / 2, p.z)),
  };
}

/** The nearest floor point to `p` inside the bounds' floor. */
export function clampFloorToBounds(p: FloorPoint, b: Bounds): FloorPoint {
  return { x: Math.min(b.width / 2, Math.max(-b.width / 2, p.x)), z: Math.min(b.depth / 2, Math.max(-b.depth / 2, p.z)) };
}

/** Two world coordinates closer than this (metres) are the same: an axis a move left alone (float noise aside). */
const SAME_AXIS_M = 1e-9;

/**
 * How a point is held inside the bounds. `before`: where it was in the world; an axis whose coordinate the move did not change is not held
 * (a model resting below y = 0 on its own geometry, dragged along the floor, stays resting). `holdY` false: the height is not held either
 * (a floor placement, To floor or a model import, which may put the origin below the floor so the geometry rests on it).
 */
export type HoldOptions = { before?: Vec3 | null; holdY?: boolean };

/** A world point held inside the bounds (see `HoldOptions`): each axis at the nearest value inside, except those left alone. */
export function holdWorldInBounds(world: Vec3, b: Bounds, { before = null, holdY = true }: HoldOptions = {}): Vec3 {
  const inside = clampToBounds(world, b);
  const kept = (k: 'x' | 'y' | 'z') => (k === 'y' && !holdY) || (before !== null && Math.abs(world[k] - before[k]) <= SAME_AXIS_M);
  return { x: kept('x') ? world.x : inside.x, y: kept('y') ? world.y : inside.y, z: kept('z') ? world.z : inside.z };
}

/**
 * A point of `parentId`'s space (a node's position or target) moved into the bounds, in the world (see `holdWorldInBounds`): unchanged
 * (the very same object) when nothing is held, else the held world point, back in the parent's space.
 */
export function clampLocalToBounds(doc: SceneDocument, shotId: string | null, parentId: string | null, p: Vec3, opts: HoldOptions = {}): Vec3 {
  const world = parentToWorld(doc, shotId, parentId, p);
  const inside = holdWorldInBounds(world, doc.bounds, opts);
  if (inside.x === world.x && inside.y === world.y && inside.z === world.z) return p;
  return parentId === null ? inside : worldToParent(doc, shotId, parentId, inside);
}

/**
 * How far a wall from `start` to `end` may move along one axis (by `d`) and stay inside the bounds' floor, given the ends' coordinates on
 * that axis and half the bounds' size there: `d` held so both ends stay inside. A wall already partly outside may still move inwards, or
 * stay where it is.
 */
function heldMove(a: number, b: number, half: number, d: number): number {
  const lo = -half - Math.min(a, b);
  const hi = half - Math.max(a, b);
  return Math.min(Math.max(hi, 0), Math.max(Math.min(lo, 0), d));
}

/** A whole wall's move by `dx`, `dz` (both its ends), held so that both ends stay inside the bounds' floor (see `heldMove`). */
export function clampWallMove(w: { start: FloorPoint; end: FloorPoint }, dx: number, dz: number, b: Bounds): { dx: number; dz: number } {
  return { dx: heldMove(w.start.x, w.end.x, b.width / 2, dx), dz: heldMove(w.start.z, w.end.z, b.depth / 2, dz) };
}

/**
 * The bounds seen from `parentId`'s space: the box (in that space) around the bounds' eight corners. Exactly the bounds for a node at the
 * top level, or under parents that only move; the box around them under a turned or scaled parent. A child's position fields run over it.
 */
export function boundsInParent(doc: SceneDocument, shotId: string | null, parentId: string | null): { min: Vec3; max: Vec3 } {
  const b = doc.bounds;
  if (parentId === null) return { min: { x: -b.width / 2, y: 0, z: -b.depth / 2 }, max: { x: b.width / 2, y: b.height, z: b.depth / 2 } };
  const min = { x: Infinity, y: Infinity, z: Infinity };
  const max = { x: -Infinity, y: -Infinity, z: -Infinity };
  for (let i = 0; i < 8; i++) {
    const c = worldToParent(doc, shotId, parentId, { x: (i & 1 ? 1 : -1) * (b.width / 2), y: i & 2 ? b.height : 0, z: (i & 4 ? 1 : -1) * (b.depth / 2) });
    for (const k of ['x', 'y', 'z'] as const) {
      min[k] = Math.min(min[k], c[k]);
      max[k] = Math.max(max[k], c[k]);
    }
  }
  return { min, max };
}

/**
 * How far (metres, at most `distance`) a point can go from `from` along the unit direction `dir` and stay inside the box `box` (the bounds in
 * the node's parent space, `boundsInParent`): where the line meets the floor, a wall or the ceiling, never less than `MIN_AIM_DISTANCE_M`.
 * A target put there keeps the direction it was put along, where holding it inside the bounds would turn it (final review I2: Aim and Set
 * from view keep their direction). From a point outside the box, the whole distance.
 */
export function reachInBounds(from: Vec3, dir: Vec3, distance: number, box: { min: Vec3; max: Vec3 }): number {
  let t = distance;
  for (const axis of ['x', 'y', 'z'] as const) {
    const p = from[axis];
    if (p < box.min[axis] || p > box.max[axis]) return distance;
    const d = dir[axis];
    if (d > 0) t = Math.min(t, (box.max[axis] - p) / d);
    else if (d < 0) t = Math.min(t, (box.min[axis] - p) / d);
  }
  return Math.max(MIN_AIM_DISTANCE_M, t);
}
