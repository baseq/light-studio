import { beforeEach, describe, expect, it } from 'vitest';
import { addNode, removeNode, setTarget, setTransform } from '../core/scene/edit';
import { createEmptyScene, createLight, createProp } from '../core/schema/factory';
import { IDENTITY_TRANSFORM } from '../core/schema/types';
import { useDocumentStore } from './documentStore';
import type { PlacedNode } from '../core/schema/types';

const S = () => useDocumentStore.getState();
const add = (name = 'Box') => {
  const p = createProp('box', name);
  S().apply((d) => addNode(d, p));
  return p;
};

beforeEach(() => {
  S().load(createEmptyScene('T', 0));
  S().setReadOnly(false);
});

describe('document store', () => {
  it('applies, undoes and redoes', () => {
    const p = add();
    expect(S().doc.nodes[p.id]).toBeDefined();
    expect(S().canUndo).toBe(true);
    S().undo();
    expect(S().doc.nodes).toEqual({});
    expect(S().canRedo).toBe(true);
    expect(S().canUndo).toBe(false);
    S().redo();
    expect(S().doc.nodes[p.id]).toEqual(p);
    expect(S().canRedo).toBe(false);
  });
  it('a new edit clears redo', () => {
    add();
    S().undo();
    add('Other');
    expect(S().canRedo).toBe(false);
  });
  it('records nothing when the recipe changes nothing', () => {
    S().apply(() => {});
    expect(S().canUndo).toBe(false);
  });
  it('a throwing recipe leaves the document untouched', () => {
    const before = S().doc;
    expect(() => S().apply((d) => removeNode(d, 'missing'))).toThrow();
    expect(S().doc).toBe(before);
    expect(S().canUndo).toBe(false);
  });
  it('a throwing recipe inside a gesture keeps earlier edits and the gesture open', () => {
    const p = add();
    S().beginGesture();
    S().apply((d) => setTransform(d, null, p.id, { ...IDENTITY_TRANSFORM, position: { x: 1, y: 0, z: 0 } }));
    expect(() => S().apply((d) => removeNode(d, 'missing'))).toThrow();
    S().apply((d) => setTransform(d, null, p.id, { ...IDENTITY_TRANSFORM, position: { x: 2, y: 0, z: 0 } }));
    S().endGesture();
    S().undo();
    expect((S().doc.nodes[p.id] as PlacedNode | undefined)?.transform).toEqual(p.transform);
    S().redo();
    expect((S().doc.nodes[p.id] as PlacedNode | undefined)?.transform.position.x).toBe(2);
  });
  it('merges a gesture into one entry', () => {
    const p = add();
    S().beginGesture();
    for (const x of [1, 2, 3]) {
      S().apply((d) => setTransform(d, null, p.id, { ...IDENTITY_TRANSFORM, position: { x, y: 0, z: 0 } }));
    }
    S().endGesture();
    S().undo();
    expect((S().doc.nodes[p.id] as PlacedNode | undefined)?.transform).toEqual(p.transform);
    S().redo();
    expect((S().doc.nodes[p.id] as PlacedNode | undefined)?.transform.position.x).toBe(3);
  });
  it('load clears history', () => {
    add();
    S().load(createEmptyScene('New', 1));
    expect(S().canUndo).toBe(false);
    expect(S().canRedo).toBe(false);
  });
  it('undo after 201 edits stops at the limit', () => {
    for (let i = 0; i < 201; i++) add(`n${i}`);
    for (let i = 0; i < 250; i++) S().undo();
    expect(Object.keys(S().doc.nodes)).toHaveLength(1);
  });
  it('ignores edits when read-only', () => {
    S().setReadOnly(true);
    add();
    expect(S().doc.nodes).toEqual({});
    expect(S().canUndo).toBe(false);
  });
  it('ignores undo and redo when read-only, but load and setReadOnly work', () => {
    const p = add();
    S().setReadOnly(true);
    S().undo();
    expect(S().doc.nodes[p.id]).toBeDefined();
    S().setReadOnly(false);
    S().undo();
    S().setReadOnly(true);
    S().redo();
    expect(S().doc.nodes).toEqual({});
    S().load(createEmptyScene('R', 2));
    expect(S().doc.metadata.title).toBe('R');
    expect(S().readOnly).toBe(true);
  });
});

describe('generation counters', () => {
  it('loadGeneration changes on load only', () => {
    const g = S().loadGeneration();
    add();
    S().beginGesture();
    S().endGesture();
    S().undo();
    expect(S().loadGeneration()).toBe(g);
    S().load(createEmptyScene('Other', 0));
    expect(S().loadGeneration()).not.toBe(g);
  });
  it('historyGeneration changes on begin, end, undo, redo and load, and not on an edit', () => {
    const seen = new Set<number>([S().historyGeneration()]);
    const step = (fn: () => void) => {
      const before = S().historyGeneration();
      fn();
      expect(S().historyGeneration()).not.toBe(before);
      seen.add(S().historyGeneration());
    };
    step(() => S().beginGesture());
    const inside = S().historyGeneration();
    add();
    expect(S().historyGeneration()).toBe(inside);
    step(() => S().endGesture());
    step(() => S().undo());
    step(() => S().redo());
    step(() => S().load(createEmptyScene('Other', 0)));
    expect(seen.size).toBe(6); // every change was to a value not seen before
  });
});

describe('aiming is one undo step per edit (M3 Task 4)', () => {
  it('setting a target, and moving an aimed light, are one undo step each', () => {
    const light = { ...createLight('spot', 'Key'), transform: { ...IDENTITY_TRANSFORM, position: { x: 0, y: 2, z: 0 } } };
    S().apply((d) => addNode(d, light));
    const added = S().doc;
    S().apply((d) => setTarget(d, null, light.id, { x: 2, y: 1.6, z: 0 }));
    const aimed = S().doc;
    S().apply((d) => setTransform(d, null, light.id, { ...(d.nodes[light.id] as PlacedNode).transform, position: { x: -1, y: 2.5, z: 1 } }));
    S().undo();
    expect(S().doc).toEqual(aimed);
    S().undo();
    // Target and rotation go back together.
    expect(S().doc).toEqual(added);
  });
});
