import { describe, it, expect } from 'vitest';
import { floorPointInView } from './placement';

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
