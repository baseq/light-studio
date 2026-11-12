import { describe, it, expect } from 'vitest';
import { clearOfBoxes, floorPointInView, levelAimToward } from './placement';

const R = 0.125;
const close = (v: { x: number; y: number; z: number }) => [v.x, v.y, v.z].map((n) => Math.round(n * 1e9) / 1e9 + 0);

describe('floorPointInView', () => {
  it('puts the centre one radius above where a downward view ray meets the floor', () => {
    // From (0, 2, 6) looking at the origin.
    const d = { x: 0, y: -2, z: -6 };
    const len = Math.hypot(d.y, d.z);
    expect(close(floorPointInView({ x: 0, y: 2, z: 6 }, { x: 0, y: d.y / len, z: d.z / len }, R))).toEqual([0, R, 0]);
    // An oblique view: the ray from (3, 4, -1) along (1, -2, 2) / 3 meets the floor 6 m along, at (5, 0, 3).
    expect(close(floorPointInView({ x: 3, y: 4, z: -1 }, { x: 1 / 3, y: -2 / 3, z: 2 / 3 }, R))).toEqual([5, R, 3]);
  });

  it('works with a direction that is not unit length', () => {
    expect(close(floorPointInView({ x: 3, y: 4, z: -1 }, { x: 1, y: -2, z: 2 }, R))).toEqual([5, R, 3]);
  });

  it('looking horizontally, puts it on the floor 3 m ahead', () => {
    expect(close(floorPointInView({ x: 1, y: 1.6, z: 2 }, { x: 0, y: 0, z: -1 }, R))).toEqual([1, R, -1]);
  });

  it('looking up, puts it on the floor 3 m ahead along the horizontal part of the view', () => {
    const s = Math.SQRT1_2;
    expect(close(floorPointInView({ x: 0, y: 1.6, z: 0 }, { x: s * 0.6, y: s, z: s * 0.8 }, R))).toEqual([1.8, R, 2.4]);
  });

  it('looking just below the horizon, where the floor is more than 50 m away, puts it 3 m ahead', () => {
    // From 1 m up, a ray falling 1 in 100 meets the floor about 100 m away.
    const d = { x: 0, y: -0.01, z: -1 };
    expect(close(floorPointInView({ x: 0, y: 1, z: 0 }, d, R))).toEqual([0, R, -3]);
  });

  it('looking straight down, puts it under the camera', () => {
    expect(close(floorPointInView({ x: 1, y: 1, z: -2 }, { x: 0, y: -1, z: 0 }, R))).toEqual([1, R, -2]);
  });

  it('straight up, with no horizontal direction, uses the origin', () => {
    expect(close(floorPointInView({ x: 4, y: 1, z: 4 }, { x: 0, y: 1, z: 0 }, R))).toEqual([0, R, 0]);
  });
});

describe('clearOfBoxes', () => {
  const R = 0.125;
  const MARGIN = 0.1;
  type Box = { min: { x: number; y: number; z: number }; max: { x: number; y: number; z: number } };
  const box = (min: [number, number, number], max: [number, number, number]): Box => ({ min: { x: min[0], y: min[1], z: min[2] }, max: { x: max[0], y: max[1], z: max[2] } });
  /** The distance from a point to a box (0 inside it). */
  const gap = (p: { x: number; y: number; z: number }, b: Box) =>
    Math.hypot(Math.max(b.min.x - p.x, 0, p.x - b.max.x), Math.max(b.min.y - p.y, 0, p.y - b.max.y), Math.max(b.min.z - p.z, 0, p.z - b.max.z));
  const origin = { x: 0, y: R, z: 0 };
  // From the default camera at (4, 3, 6) toward the origin: the camera lies along (4, 6) horizontally.
  const towardCamera = { x: 4, y: 0, z: 6 };

  it('leaves the ball where it is when nothing is in the way', () => {
    expect(clearOfBoxes(origin, towardCamera, R, [])).toEqual(origin);
    expect(clearOfBoxes(origin, towardCamera, R, [box([3, 0, 3], [4, 1, 4])])).toEqual(origin);
  });

  it('moves a ball out of a 1 m box at the origin, toward the camera, until it clears the box by the margin', () => {
    const b = box([-0.5, 0, -0.5], [0.5, 1, 0.5]);
    const p = clearOfBoxes(origin, towardCamera, R, [b]);
    expect(gap(p, b)).toBeGreaterThanOrEqual(R + MARGIN - 1e-9);
    // On the line from the start toward the camera, in steps of 0.25 m, and the first step that clears.
    const along = Math.hypot(p.x, p.z);
    expect(p.y).toBe(R);
    expect(p.x / along).toBeCloseTo(4 / Math.hypot(4, 6), 9);
    expect(p.z / along).toBeCloseTo(6 / Math.hypot(4, 6), 9);
    expect(along / 0.25).toBeCloseTo(Math.round(along / 0.25), 9);
    const before = { x: p.x - (0.25 * 4) / Math.hypot(4, 6), y: R, z: p.z - (0.25 * 6) / Math.hypot(4, 6) };
    expect(gap(before, b)).toBeLessThan(R + MARGIN);
    expect(Math.hypot(p.x - 4, p.z - 6)).toBeLessThan(Math.hypot(4, 6)); // between the box and the camera
  });

  it('clears every one of several overlapping boxes in a row', () => {
    const boxes = [box([-0.5, 0, -0.5], [0.5, 1, 0.5]), box([-0.5, 0, 0.3], [0.5, 1, 1.3]), box([-0.5, 0, 1.2], [0.5, 2, 2.2])];
    const p = clearOfBoxes(origin, { x: 0, y: 0, z: 1 }, R, boxes);
    for (const b of boxes) expect(gap(p, b)).toBeGreaterThanOrEqual(R + MARGIN - 1e-9);
    expect(p.z).toBeCloseTo(2.5, 9); // the first 0.25 m step at least 0.225 m past z = 2.2
  });

  it('stops after 40 steps (10 m) when it never clears', () => {
    const floor = box([-50, -1, -50], [50, 0.2, 50]);
    const p = clearOfBoxes(origin, { x: 0, y: 0, z: -1 }, R, [floor]);
    expect(p.x).toBeCloseTo(0, 9);
    expect(p.z).toBeCloseTo(-10, 9);
  });

  it('moves along +X when the camera is straight above', () => {
    const p = clearOfBoxes(origin, { x: 0, y: 1, z: 0 }, R, [box([-0.5, 0, -0.5], [0.5, 1, 0.5])]);
    expect(p.z).toBe(0);
    expect(p.x).toBeCloseTo(0.75, 9);
  });
});

describe('levelAimToward', () => {
  /** The camera's -Z axis in the world, from the quaternion. */
  const forward = (q: { x: number; y: number; z: number; w: number }) => ({
    x: -2 * (q.x * q.z + q.w * q.y),
    y: -2 * (q.y * q.z - q.w * q.x),
    z: -(1 - 2 * (q.x * q.x + q.y * q.y)),
  });
  it('looks level, horizontally at the target, whatever its height', () => {
    for (const [pos, target] of [
      [{ x: 0, y: 1.6, z: 4 }, { x: 0, y: 0, z: 0 }],
      [{ x: -3, y: 1.6, z: 2 }, { x: 2, y: 5, z: -6 }],
      [{ x: 5, y: 1.6, z: -1 }, { x: -4, y: 0.2, z: -1 }],
    ] as const) {
      const q = levelAimToward(pos, target, { x: 0, y: 0, z: -1 });
      const f = forward(q);
      expect(f.y).toBeCloseTo(0, 12);
      const len = Math.hypot(target.x - pos.x, target.z - pos.z);
      expect(f.x).toBeCloseTo((target.x - pos.x) / len, 9);
      expect(f.z).toBeCloseTo((target.z - pos.z) / len, 9);
      expect(q.x).toBe(0);
      expect(q.z).toBe(0);
      expect(Math.hypot(q.x, q.y, q.z, q.w)).toBeCloseTo(1, 12);
    }
  });
  it('within 0.5 m of the target it faces the way the editor camera faces, level', () => {
    const q = levelAimToward({ x: 1, y: 1.6, z: 1 }, { x: 1.2, y: 0, z: 1.1 }, { x: 0.6, y: -0.5, z: -0.8 });
    const f = forward(q);
    expect(f.y).toBeCloseTo(0, 12);
    expect(f.x).toBeCloseTo(0.6, 9);
    expect(f.z).toBeCloseTo(-0.8, 9);
  });
  it('at the target and facing straight down it is the identity', () => {
    expect(levelAimToward({ x: 0, y: 1.6, z: 0 }, { x: 0, y: 0, z: 0 }, { x: 0, y: -1, z: 0 })).toEqual({ x: 0, y: 0, z: 0, w: 1 });
  });
  it('exactly 0.5 m away it still aims at the target', () => {
    const f = forward(levelAimToward({ x: 0.5, y: 1.6, z: 0 }, { x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: -1 }));
    expect(f.x).toBeCloseTo(-1, 9);
  });
});
