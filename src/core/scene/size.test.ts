import { describe, expect, it } from 'vitest';
import { createEmptyScene, createProp } from '../schema/factory';
import type { SceneDocument, SceneNode, Transform } from '../schema/types';
import { hasSize, keepBottom, lowestWorldY, propLocalBox, scaleForSize, sizeOf } from './size';

function sceneWith(...nodes: SceneNode[]): SceneDocument {
  const d = createEmptyScene('T', 1);
  for (const n of nodes) {
    d.nodes[n.id] = n;
    d.nodeOrder.push(n.id);
  }
  return d;
}

const ROT_X_90 = { x: Math.SQRT1_2, y: 0, z: 0, w: Math.SQRT1_2 };
const ROT_Z_90 = { x: 0, y: 0, z: Math.SQRT1_2, w: Math.SQRT1_2 };
const at = (y: number, scale = { x: 1, y: 1, z: 1 }, rotation = { x: 0, y: 0, z: 0, w: 1 }, x = 0.3, z = -0.7): Transform => ({ position: { x, y, z }, rotation, scale });
const box = propLocalBox('box');

describe('size of a prop or model (size-in-metres design, rules 1 and 4)', () => {
  it('is its local box times its scale; a plane has no depth', () => {
    const s = sizeOf(box, { x: 1.6, y: 0.75, z: 0.8 });
    expect(s.x).toBeCloseTo(1.6, 9);
    expect(s.y).toBeCloseTo(0.75, 9);
    expect(s.z).toBeCloseTo(0.8, 9);
    expect(sizeOf(propLocalBox('plane'), { x: 1, y: 1, z: 1 }).z).toBe(0);
  });
  it('gives the scale for a size; none along an axis with no extent or below the minimum', () => {
    expect(scaleForSize(box, 'y', 0.75)).toBeCloseTo(0.75, 9);
    expect(scaleForSize(propLocalBox('plane'), 'z', 1)).toBeNull();
    expect(scaleForSize(box, 'x', 0.0005)).toBeNull();
    expect(scaleForSize(box, 'x', Number.NaN)).toBeNull();
  });
});

describe('keepBottom (rule 2)', () => {
  it('keeps a box on the floor', () => {
    const d = sceneWith();
    const t = keepBottom(d, null, null, at(0.5), at(0.5, { x: 1, y: 0.75, z: 1 }), box);
    expect(t.position.y).toBeCloseTo(0.375, 9);
    expect(t.position.x).toBeCloseTo(0.3, 9);
    expect(t.position.z).toBeCloseTo(-0.7, 9);
  });
  it('keeps a box on a table', () => {
    const t = keepBottom(sceneWith(), null, null, at(1.25), at(1.25, { x: 1, y: 0.5, z: 1 }), box);
    expect(t.position.y).toBeCloseTo(1.0, 9);
  });
  it('keeps the lowest point of a turned box', () => {
    const d = sceneWith();
    const before = at(1, { x: 1, y: 1, z: 2 }, ROT_X_90);
    const after = keepBottom(d, null, null, before, at(1, { x: 1, y: 1, z: 1 }, ROT_X_90), box);
    // Turned 90° about X, its local Z is upright: 2 m tall before, its bottom at 0; 1 m tall after, still at 0.
    expect(lowestWorldY(d, null, null, before, box)).toBeCloseTo(0, 9);
    expect(lowestWorldY(d, null, null, after, box)).toBeCloseTo(0, 9);
    expect(after.position.y).toBeCloseTo(0.5, 9);
  });
  it('keeps the lowest point of a child of a turned, scaled parent', () => {
    const parent = { ...createProp('box', 'P'), id: 'p' };
    parent.transform = at(1, { x: 2, y: 2, z: 2 }, ROT_Z_90, 0, 0);
    const child = { ...createProp('box', 'C'), id: 'c', parentId: 'p' };
    const d = sceneWith(parent, child);
    const before = at(0.2, { x: 0.5, y: 0.5, z: 0.5 }, undefined, 0.1, 0.1);
    const after = keepBottom(d, null, 'p', before, at(0.2, { x: 0.25, y: 0.5, z: 0.5 }, undefined, 0.1, 0.1), box);
    expect(lowestWorldY(d, null, 'p', after, box)).toBeCloseTo(lowestWorldY(d, null, 'p', before, box), 9);
    // The parent turns its X upright: the shift is along the child's own X, and its world X and Z stay.
    expect(after.position.y).toBeCloseTo(0.2, 9);
    expect(after.position.z).toBeCloseTo(0.1, 9);
  });
});

describe('a model with nothing to measure (final review)', () => {
  // A file of only empties, lights or cameras: three's box of it is empty (min +Infinity, max -Infinity).
  const empty = { min: { x: Infinity, y: Infinity, z: Infinity }, max: { x: -Infinity, y: -Infinity, z: -Infinity } };
  it('has no size, and keepBottom leaves it where it is rather than at NaN', () => {
    expect(hasSize(empty)).toBe(false);
    expect(hasSize(box)).toBe(true);
    const t = keepBottom(sceneWith(), null, null, at(0.5), at(0.5, { x: 1, y: 2, z: 1 }), empty);
    expect(t.position).toEqual({ x: 0.3, y: 0.5, z: -0.7 });
  });
});
