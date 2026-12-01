import { describe, it, expect } from 'vitest';
import { aimAtTarget, cameraAroundSubject, clearOfBoxes, floorPointInView, freeCameraPosition } from './placement';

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

describe('aimAtTarget', () => {
  const rotate = (q: { x: number; y: number; z: number; w: number }, v: [number, number, number]): [number, number, number] => {
    // v + 2 w (u x v) + 2 u x (u x v), u = (q.x, q.y, q.z)
    const [ux, uy, uz] = [q.x, q.y, q.z];
    const c1 = [uy * v[2] - uz * v[1], uz * v[0] - ux * v[2], ux * v[1] - uy * v[0]];
    const c2 = [uy * c1[2]! - uz * c1[1]!, uz * c1[0]! - ux * c1[2]!, ux * c1[1]! - uy * c1[0]!];
    return [v[0] + 2 * (q.w * c1[0]! + c2[0]!), v[1] + 2 * (q.w * c1[1]! + c2[1]!), v[2] + 2 * (q.w * c1[2]! + c2[2]!)];
  };
  const facing = { x: 0, y: 0, z: -1 };
  it.each([
    ['below', { x: 0, y: 1.6, z: 4 }, { x: 0, y: 0, z: 0 }],
    ['below, off to the side', { x: -3, y: 1.6, z: 2 }, { x: 2, y: 0.5, z: -6 }],
    ['level with', { x: 5, y: 1.6, z: -1 }, { x: -4, y: 1.6, z: -1 }],
    ['above', { x: 1, y: 1.6, z: 2 }, { x: -2, y: 5, z: -3 }],
    ['steeply below', { x: 0.6, y: 1.6, z: 0 }, { x: 0, y: 0, z: 0 }],
  ])('a target %s the camera: -Z passes through it, +X is horizontal, +Y is not pointing down', (_name, pos, target) => {
    const q = aimAtTarget(pos, target, facing);
    expect(Math.hypot(q.x, q.y, q.z, q.w)).toBeCloseTo(1, 12);
    const want = [target.x - pos.x, target.y - pos.y, target.z - pos.z];
    const len = Math.hypot(...(want as [number, number, number]));
    const f = rotate(q, [0, 0, -1]);
    // atan2 of the cross and dot products is exact near zero, where acos loses half its digits
    const cross = Math.hypot(f[1] * want[2]! - f[2] * want[1]!, f[2] * want[0]! - f[0] * want[2]!, f[0] * want[1]! - f[1] * want[0]!);
    const angle = Math.atan2(cross / len, (f[0] * want[0]! + f[1] * want[1]! + f[2] * want[2]!) / len);
    expect(angle).toBeLessThan(1e-9);
    expect(rotate(q, [1, 0, 0])[1]).toBeCloseTo(0, 12);
    expect(rotate(q, [0, 1, 0])[1]).toBeGreaterThanOrEqual(0);
  });
  it('a target below the camera tilts it down', () => {
    expect(rotate(aimAtTarget({ x: 0, y: 1.6, z: 4 }, { x: 0, y: 0, z: 0 }, facing), [0, 0, -1])[1]).toBeLessThan(0);
  });
  it('within 0.5 m of the target horizontally it is level and faces the editor camera\'s horizontal direction', () => {
    const q = aimAtTarget({ x: 1, y: 1.6, z: 1 }, { x: 1.2, y: 0, z: 1.1 }, { x: 0.6, y: -0.5, z: -0.8 });
    const f = rotate(q, [0, 0, -1]);
    expect(f[1]).toBeCloseTo(0, 12);
    expect(f[0]).toBeCloseTo(0.6, 9);
    expect(f[2]).toBeCloseTo(-0.8, 9);
  });
  it('at the target and facing straight down it is the identity', () => {
    expect(aimAtTarget({ x: 0, y: 1.6, z: 0 }, { x: 0, y: 0, z: 0 }, { x: 0, y: -1, z: 0 })).toEqual({ x: 0, y: 0, z: 0, w: 1 });
  });
  it('exactly 0.5 m away it still aims at the target, tilted steeply down', () => {
    const f = rotate(aimAtTarget({ x: 0.5, y: 1.6, z: 0 }, { x: 0, y: 0, z: 0 }, facing), [0, 0, -1]);
    expect(f[0]).toBeLessThan(0);
    expect(f[1]).toBeLessThan(-0.9);
  });
});

describe('freeCameraPosition', () => {
  const start = { x: 1, y: 1.6, z: 2 };
  const right = { x: 0, z: 1 };
  const at = (k: number, rise = 0) => ({ x: 1, y: 1.6 + rise, z: 2 + 0.75 * k });
  const far = (p: { x: number; y: number; z: number }, others: readonly { x: number; y: number; z: number }[]) => others.every((c) => Math.hypot(c.x - p.x, c.y - p.y, c.z - p.z) >= 0.5);

  it('is the start when no camera is near', () => {
    expect(freeCameraPosition(start, right, [])).toEqual(start);
    expect(freeCameraPosition(start, right, [{ x: 5, y: 1.6, z: 5 }])).toEqual(start);
  });
  it('a camera already at the start point moves it one step to the right', () => {
    expect(freeCameraPosition(start, right, [start])).toEqual(at(1));
  });
  it('a camera 0.4 m away blocks the start; one exactly 0.5 m away does not', () => {
    // (step 1 is 0.35 m from that camera too, so the search goes on to step 2)
    expect(freeCameraPosition(start, right, [{ x: 1, y: 1.6, z: 2.4 }])).toEqual(at(2));
    expect(freeCameraPosition(start, right, [{ x: 1, y: 1.6, z: 2.5 }])).toEqual(start);
  });
  it('add A, add B, delete A, add C: C takes the start, not B\'s place', () => {
    const b = at(1); // B was placed one step to the right of A, which is now deleted
    const c = freeCameraPosition(start, right, [b]);
    expect(c).toEqual(start);
    expect(far(c, [b])).toBe(true);
  });
  it('with cameras in the first steps it takes the first free one, not the count', () => {
    expect(freeCameraPosition(start, right, [at(0), at(2)])).toEqual(at(1));
    expect(freeCameraPosition(start, right, [at(0), at(1)])).toEqual(at(2));
  });
  it('nine cameras fill the steps 0 to 8: the tenth is stacked above the last, clear of all of them', () => {
    const nine = Array.from({ length: 9 }, (_, k) => at(k));
    const p = freeCameraPosition(start, right, nine);
    expect(p.x).toBe(1);
    expect(p.z).toBeCloseTo(2 + 0.75 * 8, 12);
    expect(p.y).toBeCloseTo(1.6 + 0.6, 12); // 0.3 m is still within 0.5 m of the camera below
    expect(far(p, nine)).toBe(true);
    // and an eleventh, with the tenth in place, is clear of all of those too
    const eleventh = freeCameraPosition(start, right, [...nine, p]);
    expect(far(eleventh, [...nine, p])).toBe(true);
  });
  it('always ends clear of every camera, however they are placed', () => {
    const crowd = [at(0), at(1), at(2), at(3), at(4), at(5), at(6), at(7), at(8), at(8, 0.3), at(8, 0.6), at(8, 0.9), at(8, 1.2)];
    expect(far(freeCameraPosition(start, right, crowd), crowd)).toBe(true);
  });
});

describe('cameraAroundSubject (camera-placement design, rules 2, 3 and 6)', () => {
  const subject = { x: 0, y: 0.75, z: 0 };
  const bounds = { width: 20, depth: 20, height: 8 };
  const flat = (p: { x: number; z: number }) => Math.hypot(p.x, p.z);
  // The eye 8 m south (+Z) of the subject, looking north (-Z): the view's right is +X. 60% of 8 m: the camera 4.8 m out.
  const eye = { x: 0, y: 3, z: 8 };
  const R = 4.8;
  const look = { x: 0, y: -0.5, z: -1 };
  it('the first spot is toward the eye, at 60% of its distance (held to 2.5-6 m, well in front of the eye), 1.6 m up', () => {
    const first = cameraAroundSubject(subject, eye, look, [], [], bounds)!;
    expect(first).toEqual({ x: 0, y: 1.6, z: expect.closeTo(R, 9) });
    const near = cameraAroundSubject(subject, { x: 0, y: 2, z: 4.5 }, look, [], [], bounds)!;
    expect(near.z).toBeCloseTo(2.7, 9);
    // Nearer than 2.5 / 0.6 m the floor gives way to 0.8 of the eye's distance (in front of it): 3 m gives 2.4 m.
    expect(cameraAroundSubject(subject, { x: 0, y: 2, z: 3 }, look, [], [], bounds)!.z).toBeCloseTo(2.4, 9);
    const far = cameraAroundSubject(subject, { x: 0, y: 2, z: 12 }, look, [], [], bounds)!;
    expect(far.z).toBeCloseTo(6, 9);
  });
  it('with a camera on that spot, the next is 30° round to the view’s left (away from the side drawer); with ±30° taken, 60° to the left', () => {
    const second = cameraAroundSubject(subject, eye, look, [{ x: 0, y: 1.6, z: R }], [], bounds)!;
    expect(second.x).toBeCloseTo(-R * Math.sin(Math.PI / 6), 9);
    expect(second.z).toBeCloseTo(R * Math.cos(Math.PI / 6), 9);
    const right = { x: -second.x, y: 1.6, z: second.z };
    const third = cameraAroundSubject(subject, eye, look, [{ x: 0, y: 1.6, z: R }, second, right], [], bounds)!;
    expect(third.x).toBeCloseTo(-R * Math.sin(Math.PI / 3), 9);
    expect(flat(third)).toBeCloseTo(R, 9);
  });
  it('skips a spot inside a prop (0.3 m clear) or outside the set (0.3 m in)', () => {
    const prop = { min: { x: -0.5, y: 0, z: R - 0.5 }, max: { x: 0.5, y: 2, z: R + 0.5 } };
    expect(Math.abs(cameraAroundSubject(subject, eye, look, [], [prop], bounds)!.x)).toBeGreaterThan(1);
    const small = { width: 20, depth: 8, height: 8 };
    // Depth 8: z at most 3.7, so the spot 4.8 m south is outside; the first inside is round the circle.
    const p = cameraAroundSubject(subject, eye, look, [], [], small)!;
    expect(Math.abs(p.z)).toBeLessThanOrEqual(3.7 + 1e-9);
    expect(flat(p)).toBeCloseTo(R, 9);
  });
  it('the eye straight above the subject: the view’s heading decides the side (back along it)', () => {
    const p = cameraAroundSubject(subject, { x: 0, y: 10, z: 0 }, { x: 0, y: -1, z: -0.0001 }, [], [], bounds)!;
    expect(p.z).toBeGreaterThan(2);
    expect(flat(p)).toBeCloseTo(2.5, 6);
  });
  it('every spot blocked: null (today’s placement is used)', () => {
    const tiny = { width: 2, depth: 2, height: 8 };
    expect(cameraAroundSubject(subject, eye, look, [], [], tiny)).toBeNull();
  });
});

describe('cameraAroundSubject after the final review', () => {
  const subject = { x: 0, y: 0.75, z: 0 };
  const bounds = { width: 20, depth: 20, height: 8 };
  const look = { x: 0, y: -0.5, z: -1 };
  it('with the eye 2 m from the subject, the camera stands in front of the eye (0.8 of its distance), not 2.5 m out behind it', () => {
    const p = cameraAroundSubject(subject, { x: 0, y: 2, z: 2 }, look, [], [], bounds)!;
    expect(p.z).toBeCloseTo(1.6, 9);
    expect(p.z).toBeLessThan(2);
  });
  it('a spot with a wall between it and the subject is skipped: the camera stays on the subject’s side', () => {
    // A wall across the line at z = 3, the eye outside it at z = 8: the first spot (4.8 m) is beyond the wall.
    const wall = { kind: 'wall', min: { x: -3, y: 0, z: 2.9 }, max: { x: 3, y: 2.5, z: 3.1 } };
    const p = cameraAroundSubject(subject, { x: 0, y: 3, z: 8 }, look, [], [wall], bounds)!;
    // Round the circle until the line to the subject clears the wall's end (x = ±3).
    const crosses = Math.abs(p.z) > 2.9 && Math.abs((p.x * 3) / p.z) < 3;
    expect(crosses).toBe(false);
  });
});
