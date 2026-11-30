import { describe, it, expect } from 'vitest';
import { degToRad, ROTATE_STEPS_DEG, snapScalar, snapVec3 } from './snap';

describe('snapping', () => {
  it('offers rotate steps of 1, 5, 15, 45 and 90 degrees', () => {
    expect(ROTATE_STEPS_DEG).toEqual([1, 5, 15, 45, 90]);
  });
  it('snaps to the nearest step without float noise', () => {
    expect(snapScalar(0.14, 0.1)).toBe(0.1);
    expect(snapScalar(0.15, 0.1)).toBe(0.2);
    expect(snapScalar(0.30000000000000004, 0.1)).toBe(0.3);
    expect(snapScalar(-0.26, 0.25)).toBe(-0.25);
  });
  it('snaps each component', () => {
    expect(snapVec3({ x: 1.04, y: 0.96, z: -0.04 }, 0.1)).toEqual({ x: 1, y: 1, z: 0 });
  });
  it('never returns negative zero', () => {
    expect(Object.is(snapScalar(-0.04, 0.1), 0)).toBe(true);
  });
  it('rejects a non-positive step', () => {
    expect(() => snapScalar(1, 0)).toThrow();
    expect(() => snapScalar(1, -0.1)).toThrow();
  });
  it('converts degrees to radians', () => {
    expect(degToRad(180)).toBeCloseTo(Math.PI, 12);
  });
});
