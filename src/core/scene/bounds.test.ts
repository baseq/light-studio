import { describe, it, expect } from 'vitest';
import { createCamera, createEmptyScene, createLight, createProp, createWall } from '../schema/factory';
import type { SceneDocument, SceneNode } from '../schema/types';
import { BOUNDS_LIMITS, BOUNDS_PRESETS, clampToBounds, contentExtent, DEFAULT_BOUNDS, fitBounds, minBoundsFor, reachInBounds } from './bounds';
import { MIN_AIM_DISTANCE_M } from './aim';

function sceneWith(...nodes: SceneNode[]): SceneDocument {
  const d = createEmptyScene('T', 1);
  for (const n of nodes) {
    d.nodes[n.id] = n;
    d.nodeOrder.push(n.id);
  }
  return d;
}

const boxAt = (x: number, y: number, z: number, id = `box-${x}-${y}-${z}`) => {
  const p = { ...createProp('box', id), id };
  p.transform.position = { x, y, z };
  return p;
};

describe('the bounds constants', () => {
  it('limits width and depth to 2 to 200 m and height to 2 to 50 m; the default is 20 x 20 x 8', () => {
    expect(BOUNDS_LIMITS).toEqual({ width: { min: 2, max: 200 }, depth: { min: 2, max: 200 }, height: { min: 2, max: 50 } });
    expect(DEFAULT_BOUNDS).toEqual({ width: 20, depth: 20, height: 8 });
  });

  it('offers the four presets in order, the sound stage being the default', () => {
    expect(BOUNDS_PRESETS.map((p) => [p.id, p.label, p.bounds])).toEqual([
      ['small', 'Small room', { width: 6, depth: 6, height: 3 }],
      ['studio', 'Studio', { width: 12, depth: 12, height: 6 }],
      ['stage', 'Sound stage', { width: 20, depth: 20, height: 8 }],
      ['outdoor', 'Outdoor', { width: 100, depth: 100, height: 30 }],
    ]);
    expect(BOUNDS_PRESETS.find((p) => p.id === 'stage')!.bounds).toEqual(DEFAULT_BOUNDS);
  });
});

describe('contentExtent', () => {
  it('is null for an empty scene, and for one with only a sun', () => {
    expect(contentExtent(createEmptyScene('T', 1))).toBeNull();
    const sun = createLight('sun', 'Sun');
    sun.transform.position = { x: 300, y: 200, z: -400 };
    expect(contentExtent(sceneWith(sun))).toBeNull();
  });

  it('covers every node world position, wall ends and wall heights, leaving out suns and targets', () => {
    const a = boxAt(-3, 0.5, 2);
    const spot = createLight('spot', 'Key');
    spot.transform.position = { x: 1, y: 4, z: -5 };
    spot.target = { x: 40, y: 30, z: 40 };
    const sun = createLight('sun', 'Sun');
    sun.transform.position = { x: 500, y: 500, z: 500 };
    const w = createWall({ x: 6, z: 1 }, { x: 6, z: 7 }, 'Wall 1')!;
    w.height = 5;
    expect(contentExtent(sceneWith(a, spot, sun, w))).toEqual({ minX: -3, maxX: 6, minZ: -5, maxZ: 7, maxY: 5 });
  });

  it('takes a child where its parents put it in the world', () => {
    const parent = boxAt(2, 0, 0, 'parent');
    // Turned a quarter about +Y (+X goes to -Z) and scaled 2.
    parent.transform.rotation = { x: 0, y: Math.SQRT1_2, z: 0, w: Math.SQRT1_2 };
    parent.transform.scale = { x: 2, y: 2, z: 2 };
    const child = { ...boxAt(1, 1, 0, 'child'), parentId: 'parent' };
    const e = contentExtent(sceneWith(parent, child))!;
    expect(e.maxX).toBeCloseTo(2, 12);
    expect(e.minZ).toBeCloseTo(-2, 12);
    expect(e.maxY).toBeCloseTo(2, 12);
  });

  it('covers where a shot moves a node too', () => {
    const d = sceneWith(boxAt(0, 0.5, 0, 'b'));
    d.shots.s = { id: 's', name: 'S', notes: '', cameraId: null, overrides: { b: { transform: { ...boxAt(0, 0, 0).transform, position: { x: 9, y: 0.5, z: 0 } } } } };
    d.shotOrder.push('s');
    expect(contentExtent(d)!.maxX).toBe(9);
  });
});

describe('fitBounds', () => {
  it('gives an empty scene the default bounds', () => {
    expect(fitBounds(createEmptyScene('T', 1))).toEqual(DEFAULT_BOUNDS);
  });

  it('keeps the default for content well inside it', () => {
    expect(fitBounds(sceneWith(boxAt(5, 0.5, -5), createCamera('Cam')))).toEqual(DEFAULT_BOUNDS);
  });

  it('enlarges a dimension symmetrically, to a whole metre, so the content fits with 1 m to spare', () => {
    // A box at x = 14: the width must reach 15 m each side of the origin, 30 m.
    expect(fitBounds(sceneWith(boxAt(14, 0.5, 0)))).toEqual({ width: 30, depth: 20, height: 8 });
    // At z = -12.3: 13.3 m each side, 26.6 m, rounded up to 27 m.
    expect(fitBounds(sceneWith(boxAt(0, 0.5, -12.3)))).toEqual({ width: 20, depth: 27, height: 8 });
    // A light at 9.5 m: 10.5 m high, rounded up to 11 m.
    const high = createLight('spot', 'High');
    high.transform.position = { x: 0, y: 9.5, z: 0 };
    expect(fitBounds(sceneWith(high))).toEqual({ width: 20, depth: 20, height: 11 });
  });

  it('is not enlarged by a sun far away', () => {
    const sun = createLight('sun', 'Sun');
    sun.transform.position = { x: 300, y: 200, z: -400 };
    expect(fitBounds(sceneWith(boxAt(1, 0.5, 1), sun))).toEqual(DEFAULT_BOUNDS);
  });

  it('is clamped to the limits', () => {
    expect(fitBounds(sceneWith(boxAt(500, 80, -500)))).toEqual({ width: 200, depth: 200, height: 50 });
  });
});

describe('clampToBounds', () => {
  const b = { width: 6, depth: 4, height: 3 };
  it('keeps a point inside', () => {
    expect(clampToBounds({ x: 1, y: 2, z: -1 }, b)).toEqual({ x: 1, y: 2, z: -1 });
  });
  it('holds x within half the width, z within half the depth and y from the floor to the height', () => {
    expect(clampToBounds({ x: 50, y: 50, z: 50 }, b)).toEqual({ x: 3, y: 3, z: 2 });
    expect(clampToBounds({ x: -50, y: -1, z: -50 }, b)).toEqual({ x: -3, y: 0, z: -2 });
  });
});

describe('minBoundsFor', () => {
  it('is the limits minimum for an empty scene', () => {
    expect(minBoundsFor(createEmptyScene('T', 1))).toEqual({ width: 2, depth: 2, height: 2 });
  });
  it('is the smallest box that still holds the content, with no margin, rounded up to 0.1 m', () => {
    const w = createWall({ x: -2.04, z: 0 }, { x: 1, z: 3.21 }, 'Wall 1')!;
    w.height = 2.5;
    // x reaches 2.04 m from the centre: 4.08 m, 4.1 m. z reaches 3.21 m: 6.42, 6.5 m. The wall is 2.5 m high.
    expect(minBoundsFor(sceneWith(w))).toEqual({ width: 4.1, depth: 6.5, height: 2.5 });
  });
  it('never asks for less than the limits minimum', () => {
    expect(minBoundsFor(sceneWith(boxAt(0.2, 0.5, 0)))).toEqual({ width: 2, depth: 2, height: 2 });
  });
  it('does not round a whole tenth up', () => {
    expect(minBoundsFor(sceneWith(boxAt(1.5, 0.5, 0), boxAt(0, 3, 0)))).toEqual({ width: 3, depth: 2, height: 3 });
  });
});

describe('reachInBounds (final review I2: Aim and Set from view keep their direction near the bounds)', () => {
  const box = { min: { x: -10, y: 0, z: -10 }, max: { x: 10, y: 8, z: 10 } };
  it('is the whole distance when the point stays inside', () => {
    expect(reachInBounds({ x: 0, y: 2, z: 0 }, { x: 1, y: 0, z: 0 }, 3, box)).toBeCloseTo(3, 12);
  });
  it('stops where the line meets the floor, a wall or the ceiling', () => {
    const down = { x: Math.cos(Math.PI / 3), y: -Math.sin(Math.PI / 3), z: 0 };
    expect(reachInBounds({ x: 0, y: 2, z: 0 }, down, 3, box)).toBeCloseTo(2 / Math.sin(Math.PI / 3), 9);
    expect(reachInBounds({ x: 8, y: 2, z: 0 }, { x: 1, y: 0, z: 0 }, 5, box)).toBeCloseTo(2, 9);
    expect(reachInBounds({ x: 0, y: 7, z: 0 }, { x: 0, y: 1, z: 0 }, 3, box)).toBeCloseTo(1, 9);
  });
  it('is never below the least aim distance, and is the whole distance from a point outside the bounds', () => {
    expect(reachInBounds({ x: 0, y: 0, z: 0 }, { x: 0, y: -1, z: 0 }, 3, box)).toBeCloseTo(MIN_AIM_DISTANCE_M, 12);
    expect(reachInBounds({ x: 50, y: 2, z: 0 }, { x: 1, y: 0, z: 0 }, 3, box)).toBe(3);
  });
});
