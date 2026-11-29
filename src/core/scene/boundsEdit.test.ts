import { describe, it, expect } from 'vitest';
import { produce } from 'immer';
import { createEmptyScene, createLight, createProp, createWall } from '../schema/factory';
import type { LightNode, PlacedNode, SceneDocument, SceneNode, Transform, Vec3, WallNode } from '../schema/types';
import { aimRotation, sameRotation } from './aim';
import { addNode, duplicateNode, setBounds, setTarget, setTransform, updateNode } from './edit';
import { resolveNode } from './resolve';
import { moveCorner, moveWall, wallLength } from './walls';

// Every move keeps what it moves inside the scene's bounds (M3 Task 5b), at the edit every move commits through. A 6 x 6 x 3 m room:
// x and z from -3 to 3, y from 0 to 3.
const ROOM = { width: 6, depth: 6, height: 3 };

function room(...nodes: SceneNode[]): SceneDocument {
  const d = createEmptyScene('T', 1, ROOM);
  for (const n of nodes) addNode(d, n);
  d.shots.s = { id: 's', name: 'S', notes: '', cameraId: null, overrides: {} };
  d.shotOrder.push('s');
  return d;
}

const box = (id: string, at: Vec3 = { x: 0, y: 0.5, z: 0 }, parentId: string | null = null) => {
  const p = { ...createProp('box', id), id, parentId };
  p.transform.position = { ...at };
  return p;
};
const placed = (d: SceneDocument, id: string) => d.nodes[id] as PlacedNode;
const moved = (t: Transform, position: Vec3): Transform => ({ ...t, position });
const close = (a: Vec3, b: Vec3) => {
  for (const k of ['x', 'y', 'z'] as const) expect(a[k], k).toBeCloseTo(b[k], 9);
};

describe('setTransform keeps the moved object inside the bounds', () => {
  it('holds a box dragged far past the edge at the edge (its position, not its extent)', () => {
    const d = room(box('b'));
    setTransform(d, null, 'b', moved(placed(d, 'b').transform, { x: 50, y: 50, z: -50 }));
    expect(placed(d, 'b').transform.position).toEqual({ x: 3, y: 3, z: -3 });
    setTransform(d, null, 'b', moved(placed(d, 'b').transform, { x: -9, y: -2, z: 1 }));
    expect(placed(d, 'b').transform.position).toEqual({ x: -3, y: 0, z: 1 });
  });

  it('keeps a move inside the bounds as it is', () => {
    const d = room(box('b'));
    setTransform(d, null, 'b', moved(placed(d, 'b').transform, { x: 1.234, y: 2.5, z: -2.999 }));
    expect(placed(d, 'b').transform.position).toEqual({ x: 1.234, y: 2.5, z: -2.999 });
  });

  it('clamps a move made in a shot, in the shot', () => {
    const d = room(box('b'));
    setTransform(d, 's', 'b', moved(placed(d, 'b').transform, { x: 7, y: 0.5, z: 0 }));
    expect(d.shots.s!.overrides.b!.transform!.position).toEqual({ x: 3, y: 0.5, z: 0 });
    expect(placed(d, 'b').transform.position.x).toBe(0);
  });

  it('clamps a child where its parent puts it in the world, and stores it back in the parent space', () => {
    const d = room(box('p', { x: 2, y: 0, z: 0 }), box('c', { x: 0, y: 0, z: 0 }, 'p'));
    setTransform(d, null, 'c', moved(placed(d, 'c').transform, { x: 5, y: 1, z: 0 }));
    // World x 7 is held at 3: local x 1.
    close(placed(d, 'c').transform.position, { x: 1, y: 1, z: 0 });
  });

  it('lets a sun or moon go anywhere: it stands in the sky', () => {
    const sun = { ...createLight('sun', 'Sun'), id: 'sun' };
    const d = room(sun);
    setTransform(d, null, 'sun', moved(placed(d, 'sun').transform, { x: 30, y: 40, z: -50 }));
    expect(placed(d, 'sun').transform.position).toEqual({ x: 30, y: 40, z: -50 });
  });

  it('does not move an object already outside when only its rotation is edited', () => {
    const d = room(box('b'));
    d.nodes.b = { ...placed(d, 'b'), transform: moved(placed(d, 'b').transform, { x: 9, y: 0.5, z: 0 }) } as PlacedNode;
    const turned = { ...placed(d, 'b').transform, rotation: { x: 0, y: Math.SQRT1_2, z: 0, w: Math.SQRT1_2 } };
    setTransform(d, null, 'b', turned);
    expect(placed(d, 'b').transform.position.x).toBe(9);
  });

  it('keeps an aimed light aimed from where it is held', () => {
    const spot = { ...createLight('spot', 'Key'), id: 'l' };
    const d = room(spot);
    setTarget(d, null, 'l', { x: 0, y: 1, z: 0 });
    const l = () => d.nodes.l as LightNode;
    setTransform(d, null, 'l', moved(l().transform, { x: 8, y: 2, z: 0 }));
    expect(l().transform.position).toEqual({ x: 3, y: 2, z: 0 });
    expect(l().target).toEqual({ x: 0, y: 1, z: 0 });
    expect(sameRotation(l().transform.rotation, aimRotation({ x: 3, y: 2, z: 0 }, { x: 0, y: 1, z: 0 }))).toBe(true);
  });

  it('works on an Immer draft, as the store applies it', () => {
    const d = room(box('b'));
    const next = produce(d, (draft) => setTransform(draft, null, 'b', moved(placed(d, 'b').transform, { x: 4, y: 0.5, z: 0 })));
    expect(placed(next, 'b').transform.position.x).toBe(3);
  });
});

describe('setTarget keeps the target inside the bounds', () => {
  it('holds a target dragged past the edge at the edge, and aims at it there', () => {
    const d = room({ ...createLight('spot', 'Key'), id: 'l' });
    setTarget(d, null, 'l', { x: 0, y: 10, z: 12 });
    const l = d.nodes.l as LightNode;
    expect(l.target).toEqual({ x: 0, y: 3, z: 3 });
    expect(sameRotation(l.transform.rotation, aimRotation(l.transform.position, { x: 0, y: 3, z: 3 }))).toBe(true);
  });

  it('clamps a target in a shot too', () => {
    const d = room({ ...createLight('spot', 'Key'), id: 'l' });
    setTarget(d, 's', 'l', { x: -5, y: 1, z: 0 });
    expect(resolveNode(d, 's', 'l')).toMatchObject({ target: { x: -3, y: 1, z: 0 } });
  });
});

describe('walls stay inside the bounds', () => {
  const wall = (id: string, start: { x: number; z: number }, end: { x: number; z: number }): WallNode => ({ ...createWall(start, end, id)!, id });
  const w = (d: SceneDocument, id: string) => d.nodes[id] as WallNode;

  it('moveWall holds a whole wall inside, its length kept', () => {
    const d = room(wall('a', { x: -1, z: 0 }, { x: 1, z: 0 }));
    moveWall(d, 'a', 10, -0.5);
    expect(w(d, 'a').start).toEqual({ x: 1, z: -0.5 });
    expect(w(d, 'a').end).toEqual({ x: 3, z: -0.5 });
    expect(wallLength(w(d, 'a'))).toBe(2);
  });

  it('a wall dragged by its middle (setTransform) is held the same way', () => {
    const d = room(wall('a', { x: 0, z: -1 }, { x: 0, z: 1 }));
    setTransform(d, null, 'a', { position: { x: 0, y: 1.25, z: -9 }, rotation: { x: 0, y: 0, z: 0, w: 1 }, scale: { x: 1, y: 1, z: 1 } });
    expect(w(d, 'a').start).toEqual({ x: 0, z: -3 });
    expect(w(d, 'a').end).toEqual({ x: 0, z: -1 });
  });

  it('moveCorner holds the corner inside', () => {
    const d = room(wall('a', { x: 0, z: 0 }, { x: 2, z: 0 }), wall('b', { x: 2, z: 0 }, { x: 2, z: 2 }));
    moveCorner(d, null, { x: 2, z: 0 }, { x: 8, z: -8 });
    expect(w(d, 'a').end).toEqual({ x: 3, z: -3 });
    expect(w(d, 'b').start).toEqual({ x: 3, z: -3 });
  });

  it('a wall drawn past the edge (addNode) ends at the edge', () => {
    const d = room(wall('a', { x: 0, z: 0 }, { x: 12, z: 0 }));
    expect(w(d, 'a').end).toEqual({ x: 3, z: 0 });
  });
});

describe('adding and duplicating stay inside the bounds', () => {
  it('addNode puts an object placed past the edge at the edge; a sun stays where it is', () => {
    const sun = { ...createLight('sun', 'Sun'), id: 'sun' };
    sun.transform.position = { x: 40, y: 40, z: 40 };
    const d = room(box('b', { x: 5, y: 0.5, z: -5 }), sun);
    expect(placed(d, 'b').transform.position).toEqual({ x: 3, y: 0.5, z: -3 });
    expect(placed(d, 'sun').transform.position).toEqual({ x: 40, y: 40, z: 40 });
  });

  it("Duplicate's offset is held inside the bounds when it fits neither way", () => {
    // A 2 m wide room (x from -1 to 1) with a box at 0.8 and at -0.8: +0.5 is held, so the copy goes 0.5 the other way.
    const d = createEmptyScene('T', 1, { width: 2, depth: 2, height: 2 })
    addNode(d, box('b', { x: 0.8, y: 0.5, z: 0 }))
    expect(placed(d, duplicateNode(d, 'b', () => 'copy')).transform.position.x).toBeCloseTo(0.3, 12)
  })
});

describe('setBounds', () => {
  it('sets the bounds', () => {
    const d = room();
    setBounds(d, { width: 12, height: 4 });
    expect(d.bounds).toEqual({ width: 12, depth: 6, height: 4 });
  });

  it('raises a size below what the content needs to that, and says what it raised', () => {
    const d = room(box('b', { x: 2.5, y: 2.2, z: 0 }));
    const raised = setBounds(d, { width: 2, depth: 2, height: 2 });
    expect(d.bounds).toEqual({ width: 5, depth: 2, height: 2.2 });
    expect(raised).toEqual({ width: 5, height: 2.2 });
  });

  it('refuses a size that is not a number, or above the limit, writing nothing', () => {
    const d = room();
    expect(() => setBounds(d, { width: Number.NaN })).toThrow();
    expect(() => setBounds(d, { height: 51 })).toThrow();
    expect(d.bounds).toEqual(ROOM);
  });
});

describe('fix round 1: floor placement, axes not moved, Duplicate at the edge and of a group, wall height', () => {
  it('a floor placement (To floor, a model import) may put the origin below the floor: its geometry sits above it (review M1)', () => {
    const d = room(box('b', { x: 0, y: 1, z: 0 }))
    setTransform(d, null, 'b', moved(placed(d, 'b').transform, { x: 0, y: -0.2, z: 0 }), { onFloor: true })
    expect(placed(d, 'b').transform.position.y).toBe(-0.2)
    // x and z are still held.
    setTransform(d, null, 'b', moved(placed(d, 'b').transform, { x: 9, y: -0.3, z: 0 }), { onFloor: true })
    expect(placed(d, 'b').transform.position).toEqual({ x: 3, y: -0.3, z: 0 })
    const m = box('m', { x: 0, y: -0.4, z: 0 })
    addNode(d, m, { onFloor: true })
    expect(placed(d, 'm').transform.position.y).toBe(-0.4)
  })

  it('an axis a move does not change is not held: a floor-placed model dragged along the floor stays where it rests', () => {
    const d = room(box('b'))
    setTransform(d, null, 'b', moved(placed(d, 'b').transform, { x: 0, y: -0.2, z: 0 }), { onFloor: true })
    setTransform(d, null, 'b', moved(placed(d, 'b').transform, { x: 1, y: -0.2, z: 5 }))
    expect(placed(d, 'b').transform.position).toEqual({ x: 1, y: -0.2, z: 3 })
    // A move that changes y holds it.
    setTransform(d, null, 'b', moved(placed(d, 'b').transform, { x: 1, y: -1, z: 3 }))
    expect(placed(d, 'b').transform.position.y).toBe(0)
  })

  it('Duplicate next to an edge offsets the other way, so the copy does not land on the original (review M3)', () => {
    const d = room(box('b', { x: 2.8, y: 0.5, z: 0 }))
    const copy = duplicateNode(d, 'b', () => 'copy')
    expect(placed(d, copy).transform.position).toEqual({ x: 2.3, y: 0.5, z: 0 })
    const w = { ...createWall({ x: 2, z: 0 }, { x: 2.8, z: 0 }, 'W')!, id: 'w' }
    addNode(d, w)
    duplicateNode(d, 'w', () => 'wcopy')
    const c = d.nodes.wcopy as WallNode
    expect(c.start.x).toBeCloseTo(1.5, 12)
    expect(c.end.x).toBeCloseTo(2.3, 12)
  })

  it("a duplicated group's children stay inside the bounds", () => {
    // A group at x = 1.5 with a child 1.4 m to its right (x = 2.9): the copy goes to x = 2, the child would be at 3.4.
    const d = room(box('g', { x: 1.5, y: 0.5, z: 0 }), box('c', { x: 1.4, y: 0, z: 0 }, 'g'))
    const ids = ['gc', 'cc']
    duplicateNode(d, 'g', () => ids.shift()!)
    expect(placed(d, 'gc').transform.position.x).toBe(2)
    expect(placed(d, 'cc').parentId).toBe('gc')
    expect(placed(d, 'cc').transform.position.x).toBeCloseTo(1, 12)
  })

  it('holds a wall height to the bounds height: drawn, and edited (review M4)', () => {
    const d = createEmptyScene('T', 1, { width: 6, depth: 6, height: 2 })
    addNode(d, { ...createWall({ x: 0, z: 0 }, { x: 2, z: 0 }, 'W')!, id: 'w' })
    expect((d.nodes.w as WallNode).height).toBe(2)
    const tall = createEmptyScene('T', 1, ROOM)
    addNode(tall, { ...createWall({ x: 0, z: 0 }, { x: 2, z: 0 }, 'W')!, id: 'w' })
    updateNode(tall, null, 'w', { height: 2.9 })
    expect((tall.nodes.w as WallNode).height).toBe(2.9)
    updateNode(tall, null, 'w', { height: 8 })
    expect((tall.nodes.w as WallNode).height).toBe(3)
  })
})
