import { describe, it, expect } from 'vitest';
import type { PlacedNode, PropNode, SceneDocument } from '../schema/types';
import { createEmptyScene, createProp } from '../schema/factory';

const prop = (id: string, parentId: string | null): PropNode => ({ ...createProp('box', id), id, parentId });

/** Root box A, child box B under A, and shot 's1'. */
function scene(): SceneDocument {
  const d = createEmptyScene('T', 1000);
  for (const n of [prop('A', null), prop('B', 'A')]) {
    d.nodes[n.id] = n;
    d.nodeOrder.push(n.id);
  }
  d.shots.s1 = { id: 's1', name: 'S1', notes: '', cameraId: null, overrides: {} };
  d.shotOrder.push('s1');
  return d;
}

// Test-only accessors: the ids are known to exist.
const node = (d: SceneDocument, id: string): PlacedNode => {
  const n = d.nodes[id];
  if (!n || n.kind === 'wall') throw new Error(`no node ${id} with a transform`);
  return n;
};

import { setVisible } from './edit';
import { isOverridden, resolveNode } from './resolve';

describe('resolveNode', () => {
  it('returns the base node with no shot', () => {
    const d = scene();
    expect(resolveNode(d, null, 'A')).toEqual(node(d, 'A'));
  });
  it('merges the shot override over the base', () => {
    const d = scene();
    setVisible(d, 's1', 'A', false);
    expect(resolveNode(d, 's1', 'A').visible).toBe(false);
    expect(resolveNode(d, null, 'A').visible).toBe(true);
    expect(isOverridden(d, 's1', 'A', 'visible')).toBe(true);
    expect(isOverridden(d, 's1', 'A', 'transform')).toBe(false);
  });
  it('throws on unknown node or shot ids', () => {
    const d = scene();
    expect(() => resolveNode(d, null, 'constructor')).toThrow();
    expect(() => resolveNode(d, 'nope', 'A')).toThrow();
    expect(() => isOverridden(d, 'nope', 'A', 'visible')).toThrow();
  });
});

import { applyOverride } from './resolve';
import type { NodeOverride } from '../schema/types';

describe('applyOverride', () => {
  it('returns the base unchanged without an override', () => {
    const d = scene();
    expect(applyOverride(node(d, 'A'), undefined)).toBe(node(d, 'A'));
  });
  it('applies every defined override field, including ones added later, and ignores undefined ones', () => {
    const d = scene();
    const o = { visible: false, transform: undefined, color: '#00ff00' } as unknown as NodeOverride;
    const r = applyOverride(node(d, 'A'), o);
    expect(r).toEqual({ ...node(d, 'A'), visible: false, color: '#00ff00' });
    expect((r as PlacedNode).transform).toBe(node(d, 'A').transform);
  });
});
