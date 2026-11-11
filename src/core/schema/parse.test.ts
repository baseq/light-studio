import { describe, it, expect } from 'vitest';
import { createEmptyScene, createProp } from './factory';
import { parseScene, serializeScene, type Migrations } from './parse';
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

  it('round-trips names with surrounding spaces unchanged', () => {
    const { d, p } = base();
    node(d, p).name = ' Box ';
    d.metadata.title = ' T ';
    expect(parseScene(serializeScene(d))).toEqual({ ok: true, doc: d });
  });
  it('rejects a whitespace-only name and title', () => {
    const { d, p } = base();
    node(d, p).name = '   ';
    expect(parseScene(JSON.stringify(d))).toMatchObject({ ok: false, reason: 'invalid' });
    const e = base().d;
    e.metadata.title = '  ';
    expect(parseScene(JSON.stringify(e))).toMatchObject({ ok: false, reason: 'invalid' });
  });
  it.each(['constructor', 'toString', 'hasOwnProperty', 'valueOf'])('rejects inherited name %s as a reference', (key) => {
    const { d, p } = base();
    node(d, p).parentId = key;
    expect(parseScene(JSON.stringify(d))).toMatchObject({ ok: false, reason: 'invalid' });
    const c = base().d;
    c.shots.s = { id: 's', name: 'S', notes: '', cameraId: key, overrides: {} };
    c.shotOrder = ['s'];
    expect(parseScene(JSON.stringify(c))).toMatchObject({ ok: false, reason: 'invalid' });
    const o = base().d;
    o.shots.s = { id: 's', name: 'S', notes: '', cameraId: null, overrides: { [key]: { visible: false } } };
    o.shotOrder = ['s'];
    expect(parseScene(JSON.stringify(o))).toMatchObject({ ok: false, reason: 'invalid' });
  });
  it('rejects a __proto__ node key', () => {
    const { d, p } = base();
    const text = JSON.stringify(d).replace('"nodes":{', `"nodes":{"__proto__":${JSON.stringify(node(d, p))},`);
    expect(parseScene(text)).toMatchObject({ ok: false, reason: 'invalid' });
  });
  it('rejects a two-node parent cycle', () => {
    const { d, p } = base();
    const q = createProp('sphere', 'Ball');
    d.nodes[q.id] = q;
    d.nodeOrder.push(q.id);
    node(d, p).parentId = q.id;
    q.parentId = p.id;
    expect(parseScene(JSON.stringify(d))).toMatchObject({ ok: false, reason: 'invalid' });
  });
  it('rejects a duplicate nodeOrder entry', () => {
    const { d, p } = base();
    const q = createProp('sphere', 'Ball');
    d.nodes[q.id] = q;
    d.nodeOrder = [p.id, p.id];
    expect(parseScene(JSON.stringify(d))).toMatchObject({ ok: false, reason: 'invalid' });
  });
  it('rejects a shotOrder mismatch', () => {
    const { d } = base();
    d.shots.s = { id: 's', name: 'S', notes: '', cameraId: null, overrides: {} };
    expect(parseScene(JSON.stringify(d))).toMatchObject({ ok: false, reason: 'invalid' });
  });
  it('rejects a dangling cameraId', () => {
    const { d } = base();
    d.shots.s = { id: 's', name: 'S', notes: '', cameraId: 'ghost', overrides: {} };
    d.shotOrder = ['s'];
    expect(parseScene(JSON.stringify(d))).toMatchObject({ ok: false, reason: 'invalid' });
  });
});

describe('migrations', () => {
  // A version 0 file kept its metadata under `meta`; the fake migration moves it and does not touch `version`.
  const v1 = createEmptyScene('Old', 3);
  const { metadata, ...rest } = v1;
  const v0Text = JSON.stringify({ ...rest, version: 0, meta: metadata });
  const fake: Migrations = {
    0: (old) => {
      const { meta, ...others } = old as { meta: unknown };
      return { ...others, metadata: meta };
    },
  };

  it('applies each step and stamps the new version', () => {
    const r = parseScene(v0Text, fake);
    expect(r).toEqual({ ok: true, doc: v1 });
  });
  it('a missing step is invalid', () => {
    expect(parseScene(v0Text, {})).toMatchObject({ ok: false, reason: 'invalid', message: 'No migration from version 0' });
  });
  it('the shipped table has no step from version 0', () => {
    expect(parseScene(v0Text)).toMatchObject({ ok: false, reason: 'invalid' });
  });
  it('a migration that throws or returns a non-object is invalid', () => {
    expect(parseScene(v0Text, { 0: () => { throw new Error('bad'); } })).toMatchObject({ ok: false, reason: 'invalid' });
    expect(parseScene(v0Text, { 0: () => 'nope' })).toMatchObject({ ok: false, reason: 'invalid' });
  });
});
