import { describe, expect, it } from 'vitest';
import { produce } from 'immer';
import { createBoard, createEmptyScene, createFrame, createProp } from '../schema/factory';
import { parseScene, serializeScene } from '../schema/parse';
import type { BoardNode, FrameNode, SceneDocument } from '../schema/types';
import { forwardOf } from './aim';
import { addNode, duplicateNode, isAimable, reparent, setBounce, setTarget, setTransform, updateNode } from './edit';

function sceneWithBoard(): { doc: SceneDocument; board: BoardNode } {
  const doc = createEmptyScene('T', 1);
  const board = { ...createBoard('Bounce board 1'), id: 'b' };
  addNode(doc, board);
  return { doc, board };
}

const boardOf = (doc: SceneDocument) => doc.nodes.b as BoardNode;

describe('bounce light and bounce boards (M3 Task 5c)', () => {
  it('turns bounce light off and on, in one edit each, and the scene still opens', () => {
    const doc = createEmptyScene('T', 1);
    const off = produce(doc, (d) => setBounce(d, false));
    expect(off.bounce).toBe(false);
    expect(produce(off, (d) => setBounce(d, true)).bounce).toBe(true);
    expect(parseScene(serializeScene(off))).toEqual({ ok: true, doc: off });
  });

  it('a board is aimed like a light: it turns to face its target, stays aimed when moved or turned directly', () => {
    const { doc } = sceneWithBoard();
    expect(isAimable(boardOf(doc))).toBe(true);
    const aimed = produce(doc, (d) => setTarget(d, null, 'b', { x: 3, y: 1.3, z: 0 }));
    expect(boardOf(aimed).target).toEqual({ x: 3, y: 1.3, z: 0 });
    const f = forwardOf(boardOf(aimed).transform.rotation);
    expect(f.x).toBeCloseTo(1, 9);
    expect(f.z).toBeCloseTo(0, 9);
    // Moved toward -X: still facing the target, now farther along +X.
    const moved = produce(aimed, (d) => setTransform(d, null, 'b', { ...boardOf(aimed).transform, position: { x: 0, y: 1.3, z: 3 } }));
    const g = forwardOf(boardOf(moved).transform.rotation);
    expect(g.x).toBeCloseTo(Math.SQRT1_2, 9);
    expect(g.z).toBeCloseTo(-Math.SQRT1_2, 9);
    expect(boardOf(moved).target).toEqual({ x: 3, y: 1.3, z: 0 });
    // A direct turn does not free it: it stays aimed (aim-lock design, rule 1).
    const turned = produce(aimed, (d) => setTransform(d, null, 'b', { ...boardOf(aimed).transform, rotation: { x: 0, y: 1, z: 0, w: 0 } }));
    expect(boardOf(turned).target).toEqual({ x: 3, y: 1.3, z: 0 });
    expect(boardOf(turned).transform.rotation).toEqual(boardOf(aimed).transform.rotation);
  });

  it('a duplicate keeps its own copy of the target; a board put under a parent is freed', () => {
    const { doc } = sceneWithBoard();
    const aimed = produce(doc, (d) => setTarget(d, null, 'b', { x: 3, y: 1.3, z: 0 }));
    let copyId = ''
    const dup = produce(aimed, (d) => {
      copyId = duplicateNode(d, 'b', () => 'b2');
    });
    const copy = dup.nodes[copyId] as BoardNode;
    expect(copy.target).toEqual({ x: 3, y: 1.3, z: 0 });
    expect(copy.target).not.toBe(boardOf(dup).target);
    const box = { ...createProp('box', 'Box 1'), id: 'p' };
    const parented = produce(aimed, (d) => {
      addNode(d, box);
      reparent(d, 'b', 'p', boardOf(aimed).transform);
    });
    expect(boardOf(parented).target).toBeNull();
  });

  it('a board’s size and surface are edited as fields; an unknown one is refused with nothing written', () => {
    const { doc } = sceneWithBoard();
    const flag = produce(doc, (d) => updateNode(d, null, 'b', { surface: 'black', size: '12x12' }));
    expect(boardOf(flag)).toMatchObject({ surface: 'black', size: '12x12' });
    expect(() => produce(doc, (d) => updateNode(d, null, 'b', { surface: 'mirror' }))).toThrow(/surface/);
    expect(() => produce(doc, (d) => updateNode(d, null, 'b', { size: '6x6', surface: 'gold' }))).toThrow(/size/);
    expect(() => produce(doc, (d) => updateNode(d, null, 'b', { intensity: 5 }))).toThrow(/no editable field intensity/);
  });
});

describe('diffusion frames (M3 Task 5c-2)', () => {
  it('a new frame is a full-grid 4x4 on its stand, free; it is aimed like a board, and its size and material are fields', () => {
    const doc = createEmptyScene('T', 1);
    const frame = { ...createFrame('Diffusion frame 1'), id: 'f' };
    expect(frame).toMatchObject({ kind: 'frame', size: '4x4', material: 'full', target: null });
    expect(frame.transform.position).toEqual({ x: 0, y: 1.3, z: 0 });
    addNode(doc, frame);
    expect(isAimable(frame)).toBe(true);
    const aimed = produce(doc, (d) => setTarget(d, null, 'f', { x: 0, y: 1.3, z: 3 }));
    expect(forwardOf((aimed.nodes.f as FrameNode).transform.rotation).z).toBeCloseTo(1, 9);
    const half = produce(aimed, (d) => updateNode(d, null, 'f', { material: 'half', size: '8x8' }));
    expect(half.nodes.f).toMatchObject({ material: 'half', size: '8x8' });
    expect(() => produce(doc, (d) => updateNode(d, null, 'f', { material: 'silk' }))).toThrow(/material/);
  });
});

describe('a panel never goes through the floor (review M1)', () => {
  it('added low, a 12x12 board stands with its centre half its side up; growing a 4x4 frame to 12x12 raises it; a higher one stays', () => {
    const doc = createEmptyScene('T', 1);
    const big = { ...createBoard('Bounce board 1'), id: 'b', size: '12x12' as const };
    addNode(doc, big);
    expect((doc.nodes.b as BoardNode).transform.position.y).toBeCloseTo(1.83, 9);
    addNode(doc, { ...createFrame('Diffusion frame 1'), id: 'f' });
    expect((doc.nodes.f as FrameNode).transform.position.y).toBe(1.3);
    const grown = produce(doc, (d) => updateNode(d, null, 'f', { size: '12x12' }));
    expect((grown.nodes.f as FrameNode).transform.position.y).toBeCloseTo(1.83, 9);
    // Standing higher already, it is left where it is.
    const high = produce(doc, (d) => setTransform(d, null, 'f', { ...(d.nodes.f as FrameNode).transform, position: { x: 0, y: 3, z: 0 } }));
    expect((produce(high, (d) => updateNode(d, null, 'f', { size: '8x8' })).nodes.f as FrameNode).transform.position.y).toBe(3);
    // The lowest bounds (2 m) still hold a 12x12 panel standing on its edge (1.83 m).
    const low = createEmptyScene('T', 1, { width: 10, depth: 10, height: 2 });
    addNode(low, { ...createBoard('Bounce board 1'), id: 'b', size: '12x12' });
    expect((low.nodes.b as BoardNode).transform.position.y).toBeCloseTo(1.83, 9);
  });
});
