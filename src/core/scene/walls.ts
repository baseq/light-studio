import type { FloorPoint, SceneDocument, SceneNode, Transform, WallNode } from '../schema/types';
import { clampFloorToBounds, clampWallMove } from './bounds';

// Walls (M3 spec 7.5, 7.8). A wall stores its two ends on the floor, its height and its thickness; everything else is derived here. Walls
// drawn as a chain, or whose ends were snapped together, share a corner: ends within `JOIN_EPSILON_M` of each other are one corner, and
// moving it (`moveCorner`) moves every end there. Moving a wall's middle (`moveWall`) moves its own two ends only, so it comes away from its
// neighbours. Walls are the same in every shot.

/** Wall ends nearer than this (metres) are one corner; a wall shorter than this has no length. */
export const JOIN_EPSILON_M = 0.001;
/** The heights and thicknesses a wall may have (metres). */
export const WALL_HEIGHT_RANGE = Object.freeze({ min: 0.1, max: 10 });
export const WALL_THICKNESS_RANGE = Object.freeze({ min: 0.02, max: 1 });
/** A new wall's defaults (metres): 2.5 m high, 10 cm thick, matte 70% grey. */
export const WALL_DEFAULTS = Object.freeze({ height: 2.5, thickness: 0.1, color: '#b3b3b3' });

const finitePoint = (p: FloorPoint) => Number.isFinite(p.x) && Number.isFinite(p.z);
const distance = (a: FloorPoint, b: FloorPoint) => Math.hypot(b.x - a.x, b.z - a.z);

/** A wall's length (metres): the distance between its ends. */
export function wallLength(w: Pick<WallNode, 'start' | 'end'>): number {
  return distance(w.start, w.end);
}

/**
 * The 3D transform of a wall drawn as a unit box (1 x 1 x 1, centred on its origin): its centre at the mid-point of its ends, half its
 * height above the floor; turned about the vertical so the box's +X runs from start to end; scaled to length x height x thickness.
 */
export function wallTransform(w: WallNode): Transform {
  const dx = w.end.x - w.start.x;
  const dz = w.end.z - w.start.z;
  // A turn by `a` about +Y takes +X to (cos a, 0, -sin a): along (dx, dz) for a = atan2(-dz, dx).
  const half = Math.atan2(-dz, dx) / 2;
  return {
    position: { x: (w.start.x + w.end.x) / 2, y: w.height / 2, z: (w.start.z + w.end.z) / 2 },
    rotation: { x: 0, y: Math.sin(half), z: 0, w: Math.cos(half) },
    scale: { x: Math.hypot(dx, dz), y: w.height, z: w.thickness },
  };
}

/** A node's transform: a wall's derived one (`wallTransform`), any other node's own. */
export function transformOf(node: SceneNode): Transform {
  return node.kind === 'wall' ? wallTransform(node) : node.transform;
}

/**
 * Where a wall end being drawn or dragged to `p` goes: onto the nearest of `ends` (other walls' ends) within `endRadiusM`, exactly, so the
 * two join; else, with a previous point `prev` (the wall's other end), to the nearest multiple of `angleStepDeg` (measured from +X on the
 * floor) at the same distance from `prev`; else `p` itself. End snapping wins over angle snapping. An angle step of 0 or less snaps no angle.
 */
export function snapWallPoint(p: FloorPoint, prev: FloorPoint | null, ends: readonly FloorPoint[], angleStepDeg = 15, endRadiusM = 0.15): FloorPoint {
  let best: FloorPoint | null = null;
  let bestDistance = endRadiusM;
  for (const e of ends) {
    const d = distance(p, e);
    if (d <= bestDistance) {
      best = e;
      bestDistance = d;
    }
  }
  if (best) return { x: best.x, z: best.z };
  if (!prev || !(angleStepDeg > 0)) return { x: p.x, z: p.z };
  const length = distance(prev, p);
  if (length === 0) return { x: p.x, z: p.z };
  const step = (angleStepDeg * Math.PI) / 180;
  const angle = Math.round(Math.atan2(p.z - prev.z, p.x - prev.x) / step) * step;
  return { x: prev.x + length * Math.cos(angle), z: prev.z + length * Math.sin(angle) };
}

/** Every wall's ends, for snapping (`snapWallPoint`), leaving out the walls in `except`. */
export function wallEnds(doc: SceneDocument, except: readonly string[] = []): FloorPoint[] {
  const out: FloorPoint[] = [];
  for (const id of doc.nodeOrder) {
    const n = Object.hasOwn(doc.nodes, id) ? doc.nodes[id] : undefined;
    if (n?.kind !== 'wall' || except.includes(id)) continue;
    out.push({ ...n.start }, { ...n.end });
  }
  return out;
}

export type WallJoint = { wallId: string; end: 'start' | 'end' };

/** Every wall end within `JOIN_EPSILON_M` of `p` (the walls meeting at that corner), in document order. */
export function jointsAt(doc: SceneDocument, p: FloorPoint): WallJoint[] {
  const out: WallJoint[] = [];
  for (const id of doc.nodeOrder) {
    const n = Object.hasOwn(doc.nodes, id) ? doc.nodes[id] : undefined;
    if (n?.kind !== 'wall') continue;
    if (distance(n.start, p) < JOIN_EPSILON_M) out.push({ wallId: id, end: 'start' });
    if (distance(n.end, p) < JOIN_EPSILON_M) out.push({ wallId: id, end: 'end' });
  }
  return out;
}

function requireWall(doc: SceneDocument, id: string): WallNode {
  const n = Object.hasOwn(doc.nodes, id) ? doc.nodes[id] : undefined;
  if (n?.kind !== 'wall') throw new Error(`Not a wall: ${id}`);
  return n;
}

/**
 * Moves the corner at `p` to `to` (held inside the scene's bounds: `clampFloorToBounds`): every wall end within `JOIN_EPSILON_M` of `p`
 * (`jointsAt`), in one edit, so the walls meeting there stay joined. `shotId` is the shot the edit is made in; walls are the same in every shot, so it goes to the base walls. Refused (nothing written)
 * when no wall end is at `p`, `to` is not finite, or a wall would be left with no length. Mutates `doc` (an Immer draft).
 */
export function moveCorner(doc: SceneDocument, shotId: string | null, p: FloorPoint, to: FloorPoint): void {
  void shotId;
  if (!finitePoint(p) || !finitePoint(to)) throw new Error('A corner must be a finite floor point');
  to = clampFloorToBounds(to, doc.bounds);
  const joints = jointsAt(doc, p);
  if (joints.length === 0) throw new Error(`No wall end at ${p.x}, ${p.z}`);
  for (const j of joints) {
    const w = requireWall(doc, j.wallId);
    const other = j.end === 'start' ? w.end : w.start;
    if (!(distance(other, to) >= JOIN_EPSILON_M)) throw new Error(`Wall ${j.wallId} would have no length`);
  }
  for (const j of joints) requireWall(doc, j.wallId)[j.end] = { x: to.x, z: to.z };
}

/**
 * Moves a whole wall by `dx`, `dz` on the floor (both its ends): it comes away from the walls it met. The move is held so that both ends
 * stay inside the scene's bounds (`clampWallMove`), so the wall keeps its length. Mutates `doc` (an Immer draft).
 */
export function moveWall(doc: SceneDocument, id: string, dx: number, dz: number): void {
  const w = requireWall(doc, id);
  if (!Number.isFinite(dx) || !Number.isFinite(dz)) throw new Error(`Invalid move: ${dx}, ${dz}`);
  ({ dx, dz } = clampWallMove(w, dx, dz, doc.bounds));
  if (dx === 0 && dz === 0) return;
  w.start = { x: w.start.x + dx, z: w.start.z + dz };
  w.end = { x: w.end.x + dx, z: w.end.z + dz };
}

/**
 * How far a wall is drawn past each of its ends (metres): half its thickness at an end joined to another wall (another wall's end within
 * `JOIN_EPSILON_M`), so an L or a chain closes at its outer corner with no notch; 0 at a free end. The document keeps the true ends; only
 * the drawn box (and so its shadow and picking) changes. At a sharp angle the extended boxes overlap a little inside the corner.
 */
export function wallEndExtensions(doc: SceneDocument, w: WallNode): { start: number; end: number } {
  const joined = (p: FloorPoint) => jointsAt(doc, p).some((j) => j.wallId !== w.id);
  return { start: joined(w.start) ? w.thickness / 2 : 0, end: joined(w.end) ? w.thickness / 2 : 0 };
}

/**
 * The drawn box of a wall of `length` metres in its unit box's own space (x from -0.5 at the start to 0.5 at the end, as `wallTransform`
 * scales it): its x scale and offset, to reach `extensions` past its ends.
 */
export function drawnWallBox(length: number, extensions: { start: number; end: number }): { scaleX: number; offsetX: number } {
  return { scaleX: 1 + (extensions.start + extensions.end) / length, offsetX: (extensions.end - extensions.start) / (2 * length) };
}
