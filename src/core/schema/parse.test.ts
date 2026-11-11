import { describe, it, expect } from 'vitest';
import { createEmptyScene, createProp } from './factory';
import { parseScene, serializeScene } from './parse';
import type { PropNode, SceneDocument } from './types';

const base = () => {
  const d = createEmptyScene('T', 1000);
  const p = createProp('box', 'Box');
  d.nodes[p.id] = p;
  d.nodeOrder.push(p.id);
  return { d, p };
};

// Test-only accessor: the node is known to exist, and is a prop.
const node = (d: SceneDocument, p: PropNode): PropNode => d.nodes[p.id] as PropNode;

describe('parseScene', () => {
  it('round-trips to a deeply equal document', () => {
    const { d } = base();
    const r = parseScene(serializeScene(d));
    expect(r).toEqual({ ok: true, doc: d });
  });
  it('writes the modified time when given', () => {
    const { d } = base();
    const r = parseScene(serializeScene(d, 2000));
    expect(r.ok && r.doc.metadata.modified).toBe(2000);
  });
  it('rejects text that is not JSON', () => {
    expect(parseScene('{')).toMatchObject({ ok: false, reason: 'not-json' });
  });
  it('rejects a newer version', () => {
    const { d } = base();
    const text = JSON.stringify({ ...d, version: 2 });
    expect(parseScene(text)).toMatchObject({ ok: false, reason: 'newer-version' });
  });
  it.each<[string, (d: SceneDocument, p: PropNode) => void]>([
    ['non-finite number', (d, p) => { node(d, p).transform.position.x = Infinity; }],
    ['zero scale', (d, p) => { node(d, p).transform.scale.y = 0; }],
    ['bad colour', (d, p) => { node(d, p).color = 'red'; }],
    ['missing parent', (d, p) => { node(d, p).parentId = 'nope'; }],
    ['self parent', (d, p) => { node(d, p).parentId = p.id; }],
    ['order mismatch', (d) => { d.nodeOrder = []; }],
    ['dangling override', (d) => {
      d.shots.s = { id: 's', name: 'S', notes: '', cameraId: null, overrides: { ghost: { visible: false } } };
      d.shotOrder = ['s'];
    }],
  ])('rejects %s', (_n, corrupt) => {
    const { d, p } = base();
    corrupt(d, p);
    expect(parseScene(JSON.stringify(d))).toMatchObject({ ok: false, reason: 'invalid' });
  });
});
