import { describe, it, expect } from 'vitest';
import { aimRotation, defaultTarget, distanceToTarget, focusDistanceToTarget, forwardOf, rotateVector, sameRotation, targetAhead, tiltDegrees, yawOfRotation } from './aim';
import { minFocusM } from '../optics/lens';
import type { Quat, Vec3 } from '../schema/types';

/** A small seeded generator, so the random cases are the same on every run. */
function random(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

const unit = (v: Vec3): Vec3 => {
  const l = Math.hypot(v.x, v.y, v.z);
  return { x: v.x / l, y: v.y / l, z: v.z / l };
};
const finite = (q: Quat) => [q.x, q.y, q.z, q.w].every(Number.isFinite);
const norm = (q: Quat) => Math.hypot(q.x, q.y, q.z, q.w);

describe('aimRotation', () => {
  it('turns -Z to point at the target (to 1e-9) with no roll, for 100 random pairs', () => {
    const r = random(42);
    const at = () => ({ x: (r() - 0.5) * 20, y: r() * 6, z: (r() - 0.5) * 20 });
    let done = 0;
    while (done < 100) {
      const p = at();
      const t = at();
      const d = unit({ x: t.x - p.x, y: t.y - p.y, z: t.z - p.z });
      // Within 0.5 degrees of vertical is the degenerate case, tested below.
      if (Math.abs(d.y) > Math.cos((0.5 * Math.PI) / 180)) continue;
      const q = aimRotation(p, t, 1.234);
      expect(norm(q)).toBeCloseTo(1, 12);
      const f = forwardOf(q);
      expect(f.x).toBeCloseTo(d.x, 9);
      expect(f.y).toBeCloseTo(d.y, 9);
      expect(f.z).toBeCloseTo(d.z, 9);
      // No roll: the turned +X is level, and the turned +Y points up.
      expect(Math.abs(rotateVector(q, { x: 1, y: 0, z: 0 }).y)).toBeLessThan(1e-12);
      expect(rotateVector(q, { x: 0, y: 1, z: 0 }).y).toBeGreaterThan(0);
      done++;
    }
  });

  it('faces east (+X) at yaw -90 degrees, level, as the plan measures yaw', () => {
    const q = aimRotation({ x: 0, y: 1, z: 0 }, { x: 5, y: 1, z: 0 });
    expect(yawOfRotation(q)).toBeCloseTo(-Math.PI / 2, 12);
    expect(forwardOf(q).x).toBeCloseTo(1, 12);
  });

  it('a target at the node itself (under 1 mm) keeps the previous yaw, level, and is finite', () => {
    const p = { x: 1, y: 2, z: 3 };
    for (const t of [p, { x: 1.0005, y: 2, z: 3 }, { x: 1, y: 2.0009, z: 3 }]) {
      const q = aimRotation(p, t, 0.7);
      expect(finite(q)).toBe(true);
      expect(norm(q)).toBeCloseTo(1, 12);
      expect(yawOfRotation(q)).toBeCloseTo(0.7, 12);
      expect(forwardOf(q).y).toBeCloseTo(0, 12);
    }
  });

  it.each([
    ['straight down', { x: 0, y: -2, z: 0 }, -1],
    ['straight up', { x: 0, y: 3, z: 0 }, 1],
    ['0.3 degrees off straight down', { x: Math.tan((0.3 * Math.PI) / 180) * 2, y: -2, z: 0 }, -1],
  ])('a target %s keeps the previous yaw and pitches 89.5 degrees: finite, no flip', (_name, offset, sign) => {
    const p = { x: 1, y: 2.5, z: -1 };
    const t = { x: p.x + offset.x, y: p.y + offset.y, z: p.z + offset.z };
    const q = aimRotation(p, t, -2);
    expect(finite(q)).toBe(true);
    const f = forwardOf(q);
    expect((Math.asin(f.y) * 180) / Math.PI).toBeCloseTo(sign * 89.5, 9);
    expect(yawOfRotation(q)).toBeCloseTo(-2, 9);
    expect(Math.abs(rotateVector(q, { x: 1, y: 0, z: 0 }).y)).toBeLessThan(1e-12);
  });

  it('just outside the vertical limit (1 degree off straight down) aims exactly', () => {
    const p = { x: 0, y: 3, z: 0 };
    const t = { x: Math.tan(Math.PI / 180) * 2, y: 1, z: 0 };
    const f = forwardOf(aimRotation(p, t, 0));
    const d = unit({ x: t.x, y: -2, z: 0 });
    expect(f.x).toBeCloseTo(d.x, 12);
    expect(f.y).toBeCloseTo(d.y, 12);
  });
});

describe('defaultTarget', () => {
  const objects = [{ centre: { x: 4, y: 0.5, z: 0 } }, { centre: { x: 1, y: 0.25, z: 1.5 } }, { centre: { x: -3, y: 1, z: -3 } }];

  it('is the nearest object centre (measured on the floor) at 1.6 m', () => {
    expect(defaultTarget({ x: 0, y: 0, z: 0 }, objects, 0)).toEqual({ x: 1, y: 1.6, z: 1.5 });
    expect(defaultTarget({ x: 3, y: 2, z: 0 }, objects, 0)).toEqual({ x: 4, y: 1.6, z: 0 });
  });

  it('leaves walls out: the nearest object that is not a wall, or 3 m ahead when there are only walls', () => {
    const wall = { kind: 'wall' as const, centre: { x: 0.2, y: 1.25, z: 0 } };
    expect(defaultTarget({ x: 0, y: 0, z: 0 }, [wall, ...objects], 0)).toEqual({ x: 1, y: 1.6, z: 1.5 });
    expect(defaultTarget({ x: 0, y: 0, z: 0 }, [wall, { kind: 'prop', centre: { x: 2, y: 0.5, z: 0 } }], 0)).toEqual({ x: 2, y: 1.6, z: 0 });
    const ahead = defaultTarget({ x: 1, y: 2, z: 1 }, [wall], 0);
    expect(ahead.x).toBeCloseTo(1, 12);
    expect(ahead.z).toBeCloseTo(-2, 12);
  });

  it('for a camera (atObjectHeight), the nearest object centre at its own height, so the object is in frame; 1.6 m on an empty floor', () => {
    expect(defaultTarget({ x: 0, y: 0, z: 0 }, objects, 0, { atObjectHeight: true })).toEqual({ x: 1, y: 0.25, z: 1.5 });
    expect(defaultTarget({ x: 3, y: 2, z: 0 }, objects, 0, { atObjectHeight: true })).toEqual({ x: 4, y: 0.5, z: 0 });
    const wall = { kind: 'wall' as const, centre: { x: 0.2, y: 1.25, z: 0 } };
    expect(defaultTarget({ x: 0, y: 0, z: 0 }, [wall, { kind: 'prop', centre: { x: 2, y: 0.5, z: 0 } }], 0, { atObjectHeight: true })).toEqual({ x: 2, y: 0.5, z: 0 });
    const ahead = defaultTarget({ x: 1, y: 2, z: 1 }, [wall], 0, { atObjectHeight: true });
    expect(ahead.y).toBe(1.6);
    expect(ahead.z).toBeCloseTo(-2, 12);
  });

  it('on an empty floor, is 3 m along the facing yaw at 1.6 m', () => {
    const north = defaultTarget({ x: 1, y: 2, z: 1 }, [], 0);
    expect(north.x).toBeCloseTo(1, 12);
    expect(north.y).toBe(1.6);
    expect(north.z).toBeCloseTo(-2, 12);
    const east = defaultTarget({ x: 1, y: 2, z: 1 }, [], -Math.PI / 2);
    expect(east.x).toBeCloseTo(4, 12);
    expect(east.z).toBeCloseTo(1, 12);
  });
});

describe('targetAhead', () => {
  it('is 3 m ahead along the node’s yaw, at its own height', () => {
    const q = aimRotation({ x: 0, y: 2, z: 0 }, { x: 1, y: 0, z: 0 });
    const t = targetAhead({ x: 0, y: 2, z: 0 }, q);
    expect(t.x).toBeCloseTo(3, 12);
    expect(t.y).toBe(2);
    expect(t.z).toBeCloseTo(0, 12);
  });
});

describe('tiltDegrees', () => {
  it('is 15.4 degrees down from (0, 2.4, 0) to (2.9, 1.6, 0)', () => {
    expect(tiltDegrees({ x: 0, y: 2.4, z: 0 }, { x: 2.9, y: 1.6, z: 0 })).toBeCloseTo(15.4, 1);
  });
  it('is negative looking up, and 0 for coincident points', () => {
    expect(tiltDegrees({ x: 0, y: 1, z: 0 }, { x: 0, y: 2, z: 1 })).toBeCloseTo(-45, 9);
    expect(tiltDegrees({ x: 1, y: 1, z: 1 }, { x: 1, y: 1, z: 1 })).toBe(0);
  });
});

describe('focusDistanceToTarget', () => {
  const at = (position: Vec3, rotation: Quat) => ({ position, rotation, scale: { x: 1, y: 1, z: 1 } });

  it('uses the distance along the optical axis for a target off the axis', () => {
    // Looking along -Z from the origin; the target is 4 m ahead and 3 m to the side: 5 m away, 4 m along the axis.
    const cam = at({ x: 0, y: 1.6, z: 0 }, { x: 0, y: 0, z: 0, w: 1 });
    const target = { x: 3, y: 1.6, z: -4 };
    expect(distanceToTarget(cam.position, target)).toBeCloseTo(5, 12);
    expect(focusDistanceToTarget(cam, target, 35)).toBeCloseTo(4, 12);
  });

  it('is the straight distance for a target on the axis of an aimed camera', () => {
    const p = { x: 1, y: 2, z: 3 };
    const t = { x: -2, y: 1, z: -1 };
    expect(focusDistanceToTarget(at(p, aimRotation(p, t)), t, 50)).toBeCloseTo(distanceToTarget(p, t), 9);
  });

  it('never goes below the lens’s closest focus (a target behind or at the camera)', () => {
    const cam = at({ x: 0, y: 1, z: 0 }, { x: 0, y: 0, z: 0, w: 1 });
    expect(focusDistanceToTarget(cam, { x: 0, y: 1, z: 2 }, 135)).toBe(minFocusM(135));
    expect(focusDistanceToTarget(cam, { x: 0, y: 1, z: -0.05 }, 24)).toBe(Math.max(0.1, minFocusM(24)));
  });
});

describe('sameRotation', () => {
  it('treats q and -q as the same rotation', () => {
    const q = aimRotation({ x: 0, y: 0, z: 0 }, { x: 1, y: 1, z: 1 });
    expect(sameRotation(q, { x: -q.x, y: -q.y, z: -q.z, w: -q.w })).toBe(true);
    expect(sameRotation(q, { x: 0, y: 0, z: 0, w: 1 })).toBe(false);
  });
});
