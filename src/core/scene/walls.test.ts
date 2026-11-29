import { describe, it, expect } from 'vitest';
import { produce } from 'immer';
import { createEmptyScene, createProp, createWall } from '../schema/factory';
import { parseScene, serializeScene } from '../schema/parse';
import type { SceneDocument, WallNode } from '../schema/types';
import { rotateVector } from './aim';
import { addNode, duplicateNode, removeNode, reparent, setTransform, updateNode } from './edit';
import { drawnWallBox, JOIN_EPSILON_M, jointsAt, moveCorner, moveWall, snapWallPoint, transformOf, wallEndExtensions, wallLength, wallTransform } from './walls';

const wall = (id: string, start: { x: number; z: number }, end: { x: number; z: number }): WallNode => ({ ...createWall(start, end, id)!, id });

/** An L of two walls drawn as a chain: a (0,0)->(4,0) and b (4,0)->(4,3), and shot 's'. */
function lScene(): SceneDocument {
  const d = createEmptyScene('T', 1);
  addNode(d, wall('a', { x: 0, z: 0 }, { x: 4, z: 0 }));
  addNode(d, wall('b', { x: 4, z: 0 }, { x: 4, z: 3 }));
  d.shots.s = { id: 's', name: 'S', notes: '', cameraId: null, overrides: {} };
  d.shotOrder.push('s');
  return d;
}
const w = (d: SceneDocument, id: string) => d.nodes[id] as WallNode;

describe('createWall', () => {
  it('makes a 2.5 m high, 0.1 m thick, matte 70% grey wall between two floor points', () => {
    const made = createWall({ x: 1, z: 2 }, { x: 3, z: 2 }, 'Wall 1');
    expect(made).toMatchObject({ kind: 'wall', name: 'Wall 1', parentId: null, visible: true, start: { x: 1, z: 2 }, end: { x: 3, z: 2 }, height: 2.5, thickness: 0.1, color: '#b3b3b3' });
  });
  it('refuses a zero-length wall (returns null)', () => {
    expect(createWall({ x: 1, z: 1 }, { x: 1, z: 1 }, 'W')).toBeNull();
    expect(createWall({ x: 1, z: 1 }, { x: 1 + JOIN_EPSILON_M / 2, z: 1 }, 'W')).toBeNull();
  });
  it('refuses points that are not finite', () => {
    expect(createWall({ x: NaN, z: 1 }, { x: 1, z: 1 }, 'W')).toBeNull();
  });
});

describe('wallTransform', () => {
  it('of a wall (0,0)->(4,0), 2.5 high and 0.1 thick: centre (2, 1.25, 0), size 4 x 2.5 x 0.1', () => {
    const t = wallTransform(wall('a', { x: 0, z: 0 }, { x: 4, z: 0 }));
    expect(t.position).toEqual({ x: 2, y: 1.25, z: 0 });
    expect(t.scale).toEqual({ x: 4, y: 2.5, z: 0.1 });
    expect(t.rotation.y).toBeCloseTo(0, 12);
    expect(t.rotation.w).toBeCloseTo(1, 12);
  });
  it('turns the unit box so its length (+X) runs from start to end, standing upright', () => {
    for (const [ex, ez] of [[0, 3], [-2, -2], [3, -1], [-1, 0.5]] as const) {
      const t = wallTransform(wall('w', { x: 1, z: 1 }, { x: 1 + ex, z: 1 + ez }));
      const along = rotateVector(t.rotation, { x: 1, y: 0, z: 0 });
      const len = Math.hypot(ex, ez);
      expect(along.x).toBeCloseTo(ex / len, 12);
      expect(along.y).toBeCloseTo(0, 12);
      expect(along.z).toBeCloseTo(ez / len, 12);
      expect(rotateVector(t.rotation, { x: 0, y: 1, z: 0 }).y).toBeCloseTo(1, 12);
      expect(t.position).toEqual({ x: 1 + ex / 2, y: 1.25, z: 1 + ez / 2 });
      expect(t.scale.x).toBeCloseTo(len, 12);
    }
  });
  it('is what transformOf gives a wall; other nodes give their own transform', () => {
    const a = wall('a', { x: 0, z: 0 }, { x: 4, z: 0 });
    expect(transformOf(a)).toEqual(wallTransform(a));
    const p = createProp('box', 'B');
    expect(transformOf(p)).toBe(p.transform);
    expect(wallLength(a)).toBe(4);
  });
});

describe('snapWallPoint', () => {
  const ends = [{ x: 4, z: 0 }, { x: 4, z: 3 }];
  it('snaps a point 0.1 m from an existing end onto it, before any angle snapping', () => {
    expect(snapWallPoint({ x: 4.1, z: 0 }, null, ends)).toEqual({ x: 4, z: 0 });
    expect(snapWallPoint({ x: 4.06, z: 3.08 }, { x: 0, z: 0 }, ends)).toEqual({ x: 4, z: 3 });
  });
  it('otherwise snaps to the nearest 15 degrees from the previous point, keeping the distance', () => {
    // 10 degrees from +X, 2 m: snapped to 15 degrees.
    const a = (10 * Math.PI) / 180;
    const p = snapWallPoint({ x: 2 * Math.cos(a), z: 2 * Math.sin(a) }, { x: 0, z: 0 }, ends);
    expect(p.x).toBeCloseTo(2 * Math.cos(Math.PI / 12), 12);
    expect(p.z).toBeCloseTo(2 * Math.sin(Math.PI / 12), 12);
    // 5 degrees: level.
    const b = (5 * Math.PI) / 180;
    const q = snapWallPoint({ x: 1 + 3 * Math.cos(b), z: 1 - 3 * Math.sin(b) }, { x: 1, z: 1 }, ends);
    expect(q.x).toBeCloseTo(4, 12);
    expect(q.z).toBeCloseTo(1, 12);
  });
  it('leaves a point far from every end, with no previous point or no angle step, where it is', () => {
    expect(snapWallPoint({ x: 1.23, z: 4.56 }, null, ends)).toEqual({ x: 1.23, z: 4.56 });
    expect(snapWallPoint({ x: 1.23, z: 4.56 }, { x: 0, z: 0 }, ends, 0)).toEqual({ x: 1.23, z: 4.56 });
  });
  it('an end just outside 0.15 m is not snapped to', () => {
    expect(snapWallPoint({ x: 4.16, z: 0 }, null, ends)).toEqual({ x: 4.16, z: 0 });
  });
});

describe('jointsAt', () => {
  it('lists every wall end within 1 mm of the point', () => {
    const d = lScene();
    expect(jointsAt(d, { x: 4, z: 0 })).toEqual([
      { wallId: 'a', end: 'end' },
      { wallId: 'b', end: 'start' },
    ]);
    expect(jointsAt(d, { x: 4 + JOIN_EPSILON_M / 2, z: 0 })).toHaveLength(2);
    expect(jointsAt(d, { x: 0, z: 0 })).toEqual([{ wallId: 'a', end: 'start' }]);
    expect(jointsAt(d, { x: 2, z: 0 })).toEqual([]);
  });
});

describe('moveCorner', () => {
  it('moves both walls of a chain at their shared corner, in one undo step', () => {
    const d = lScene();
    // One edit (one produce, as the document store's `apply` makes one history entry of): both walls change in it, the document before it
    // (what an undo goes back to) has neither change.
    const next = produce(d, (draft) => moveCorner(draft, null, { x: 4, z: 0 }, { x: 5, z: 1 }));
    expect(w(d, 'a').end).toEqual({ x: 4, z: 0 });
    expect(w(d, 'b').start).toEqual({ x: 4, z: 0 });
    expect(w(next, 'a').start).toEqual({ x: 0, z: 0 });
    expect(w(next, 'a').end).toEqual({ x: 5, z: 1 });
    expect(w(next, 'b').start).toEqual({ x: 5, z: 1 });
    expect(w(next, 'b').end).toEqual({ x: 4, z: 3 });
    // Still joined.
    expect(jointsAt(next, { x: 5, z: 1 })).toHaveLength(2);
  });
  it('goes to the base walls in a shot (walls are not overridden per shot)', () => {
    const d = lScene();
    moveCorner(d, 's', { x: 0, z: 0 }, { x: -1, z: 0 });
    expect(w(d, 'a').start).toEqual({ x: -1, z: 0 });
    expect(d.shots.s!.overrides).toEqual({});
  });
  it('refuses, changing nothing, a move that would leave a wall with no length, a point with no wall end, or a non-finite point', () => {
    const d = lScene();
    const before = structuredClone(d);
    expect(() => moveCorner(d, null, { x: 4, z: 0 }, { x: 0, z: 0 })).toThrow();
    expect(() => moveCorner(d, null, { x: 2, z: 0 }, { x: 1, z: 1 })).toThrow();
    expect(() => moveCorner(d, null, { x: 4, z: 0 }, { x: Infinity, z: 1 })).toThrow();
    expect(d).toEqual(before);
  });
});

describe('moveWall', () => {
  it('moves both ends, leaving its former neighbour where it was (it detaches)', () => {
    const d = lScene();
    moveWall(d, 'b', 1, -0.5);
    expect(w(d, 'b').start).toEqual({ x: 5, z: -0.5 });
    expect(w(d, 'b').end).toEqual({ x: 5, z: 2.5 });
    expect(w(d, 'a').start).toEqual({ x: 0, z: 0 });
    expect(w(d, 'a').end).toEqual({ x: 4, z: 0 });
    expect(jointsAt(d, { x: 4, z: 0 })).toEqual([{ wallId: 'a', end: 'end' }]);
  });
  it('refuses a node that is not a wall, or a non-finite move', () => {
    const d = lScene();
    addNode(d, { ...createProp('box', 'B'), id: 'p' });
    expect(() => moveWall(d, 'p', 1, 0)).toThrow();
    expect(() => moveWall(d, 'a', NaN, 0)).toThrow();
    expect(w(d, 'a').start).toEqual({ x: 0, z: 0 });
  });
});

describe('walls in the scene edits', () => {
  it('setTransform moves a wall along the floor by the change of its centre (height, turn and size ignored)', () => {
    const d = lScene();
    const t = wallTransform(w(d, 'a'));
    setTransform(d, null, 'a', { position: { x: t.position.x + 1, y: 5, z: t.position.z + 2 }, rotation: { x: 0, y: 0.7071, z: 0, w: 0.7071 }, scale: { x: 9, y: 9, z: 9 } });
    expect(w(d, 'a').start).toEqual({ x: 1, z: 2 });
    expect(w(d, 'a').end).toEqual({ x: 5, z: 2 });
    expect(w(d, 'a').height).toBe(2.5);
    // The neighbour stays.
    expect(w(d, 'b').start).toEqual({ x: 4, z: 0 });
  });
  it('updateNode sets a wall’s height, thickness and colour on the base node, also in a shot, and refuses values out of range', () => {
    const d = lScene();
    updateNode(d, 's', 'a', { height: 3, thickness: 0.2, color: '#ff0000', visible: false });
    expect(w(d, 'a')).toMatchObject({ height: 3, thickness: 0.2, color: '#ff0000', visible: false });
    expect(d.shots.s!.overrides).toEqual({});
    expect(() => updateNode(d, null, 'a', { height: 0 })).toThrow();
    expect(() => updateNode(d, null, 'a', { height: 11 })).toThrow();
    expect(() => updateNode(d, null, 'a', { thickness: 0.01 })).toThrow();
    expect(() => updateNode(d, null, 'a', { end: { x: 0, z: 0 } })).toThrow();
    expect(() => updateNode(d, null, 'a', { transform: wallTransform(w(d, 'a')) })).toThrow();
  });
  it('a wall cannot be put under a parent, nor be one', () => {
    const d = lScene();
    addNode(d, { ...createProp('box', 'B'), id: 'p' });
    expect(() => reparent(d, 'a', 'p', wallTransform(w(d, 'a')))).toThrow();
    expect(() => reparent(d, 'p', 'a', createProp('box', 'B').transform)).toThrow();
    expect(() => addNode(d, { ...createProp('box', 'C'), id: 'q', parentId: 'a' })).toThrow();
  });
  it('duplicates a wall 0.5 m along +X, and removes one', () => {
    const d = lScene();
    const id = duplicateNode(d, 'a', () => 'a2');
    expect(id).toBe('a2');
    expect(w(d, 'a2')).toMatchObject({ name: 'a copy', start: { x: 0.5, z: 0 }, end: { x: 4.5, z: 0 } });
    removeNode(d, 'a2');
    expect(d.nodeOrder).toEqual(['a', 'b']);
  });
  it('a scene with walls saves and opens unchanged', () => {
    const d = lScene();
    expect(parseScene(serializeScene(d))).toEqual({ ok: true, doc: d });
  });
});

describe('wallEndExtensions (closing outer corners)', () => {
  it('extends an end joined to another wall by half the wall’s thickness, and leaves a free end as it is', () => {
    const d = lScene();
    expect(wallEndExtensions(d, w(d, 'a'))).toEqual({ start: 0, end: 0.05 });
    expect(wallEndExtensions(d, w(d, 'b'))).toEqual({ start: 0.05, end: 0 });
    // A thicker wall extends by its own half thickness.
    updateNode(d, null, 'b', { thickness: 0.3 });
    expect(wallEndExtensions(d, w(d, 'b'))).toEqual({ start: 0.15, end: 0 });
  });
  it('a lone wall has no extensions; one end of a closed loop meeting two walls is extended once', () => {
    const d = createEmptyScene('T', 1);
    addNode(d, wall('x', { x: 0, z: 0 }, { x: 2, z: 0 }));
    expect(wallEndExtensions(d, w(d, 'x'))).toEqual({ start: 0, end: 0 });
    addNode(d, wall('y', { x: 2, z: 0 }, { x: 2, z: 2 }));
    addNode(d, wall('z', { x: 2, z: 0 }, { x: 4, z: 1 }));
    expect(wallEndExtensions(d, w(d, 'x'))).toEqual({ start: 0, end: 0.05 });
  });
  it('the drawn box of a joined end reaches half a thickness past it; the document keeps the true ends', () => {
    const d = lScene();
    const box = drawnWallBox(wallTransform(w(d, 'a')).scale.x, wallEndExtensions(d, w(d, 'a')));
    // In the unit box's own space (x from -0.5 at the start to 0.5 at the end of a 4 m wall): 4.05 m long, shifted 2.5 cm toward the end.
    expect(box.scaleX * 4).toBeCloseTo(4.05, 12);
    expect(box.offsetX * 4).toBeCloseTo(0.025, 12);
    expect(w(d, 'a').end).toEqual({ x: 4, z: 0 });
  });
});
