import { describe, it, expect } from 'vitest';
import { createEmptyScene, createLight, createModel, createProp, DEFAULT_ENVIRONMENT } from './factory';
import { IDENTITY_TRANSFORM } from './types';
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
    const text = JSON.stringify({ ...d, version: 3 });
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
  const { metadata, ...withV2 } = v1;
  const rest = Object.fromEntries(Object.entries(withV2).filter(([k]) => k !== 'assets' && k !== 'environment'));
  const v0Text = JSON.stringify({ ...rest, version: 0, meta: metadata });
  const fake: Migrations = {
    1: (old) => ({ ...(old as object), assets: {}, environment: DEFAULT_ENVIRONMENT }),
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

const HASH_A = 'a'.repeat(64);
const HASH_B = 'b'.repeat(64);

/** Light 'l', prop 'p', model 'm' with asset HASH_A, and shot 's'. */
function lit() {
  const d = createEmptyScene('T', 1000);
  d.assets[HASH_A] = { id: HASH_A, kind: 'model', name: 'chair.glb', ext: 'glb', bytes: 5 };
  for (const n of [
    { ...createLight('spot', 'Key'), id: 'l' },
    { ...createProp('box', 'Box'), id: 'p' },
    { ...createModel(HASH_A, 'Chair'), id: 'm' },
  ]) {
    d.nodes[n.id] = n;
    d.nodeOrder.push(n.id);
  }
  d.shots.s = { id: 's', name: 'S', notes: '', cameraId: null, overrides: {} };
  d.shotOrder = ['s'];
  return d;
}
const light = (d: SceneDocument) => d.nodes.l as Extract<SceneDocument['nodes'][string], { kind: 'light' }>;

describe('version 2', () => {
  it('migrates a version 1 scene', () => {
    const v1 = { version: 1, metadata: { title: 'T', author: '', created: 1, modified: 1 },
      nodes: { p: { id: 'p', kind: 'prop', name: 'Box', parentId: null, transform: IDENTITY_TRANSFORM,
                    visible: true, shape: 'box', color: '#b8b8b8' } },
      nodeOrder: ['p'], shots: {}, shotOrder: [] };
    const r = parseScene(JSON.stringify(v1));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.doc.version).toBe(2);
    expect(r.doc.nodes.p).toMatchObject({ surface: 'paint', castShadow: true, receiveShadow: true });
    expect(r.doc.assets).toEqual({});
    expect(r.doc.environment).toEqual(DEFAULT_ENVIRONMENT);
    expect(parseScene(serializeScene(r.doc))).toEqual({ ok: true, doc: r.doc });
  });
  it('round-trips a scene with a model, a light, an asset and an environment', () => {
    const d = lit();
    d.assets[HASH_B] = { id: HASH_B, kind: 'hdri', name: 'sky.hdr', ext: 'hdr', bytes: 9, upIrradiance: 2.5 };
    d.environment = { source: { kind: 'asset', assetId: HASH_B }, illuminanceLux: 20000, rotationDeg: 30, showBackground: false, exposureEv: 12 };
    d.shots.s!.overrides.l = { intensity: 7, colorKelvin: 3200, enabled: false, castShadow: false };
    expect(parseScene(serializeScene(d))).toEqual({ ok: true, doc: d });
  });
  it.each<[string, (d: SceneDocument) => void]>([
    ['model with unknown asset', (d) => { (d.nodes.m as { assetId: string }).assetId = HASH_B; }],
    ['environment with unknown asset', (d) => { d.environment.source = { kind: 'asset', assetId: HASH_B }; }],
    ['environment pointing at a model asset', (d) => { d.environment.source = { kind: 'asset', assetId: HASH_A }; }],
    ['model pointing at an hdri asset', (d) => { d.assets[HASH_A]!.kind = 'hdri'; }],
    ['asset key differs from id', (d) => { d.assets.x = { ...d.assets[HASH_A]! }; delete d.assets[HASH_A]; }],
    ['asset id that is not a hash', (d) => { d.assets.x = { ...d.assets[HASH_A]!, id: 'x' }; }],
    ['light key overridden on a prop', (d) => { d.shots.s!.overrides.p = { intensity: 5 }; }],
    ['light key overridden on a model', (d) => { d.shots.s!.overrides.m = { enabled: false }; }],
    ['kelvin out of range', (d) => { light(d).colorKelvin = 1500; }],
    ['negative intensity', (d) => { light(d).intensity = -1; }],
    ['cone out of range', (d) => { light(d).coneDeg = 170; }],
    ['soft box below minimum size', (d) => { light(d).width = 0.01; }],
    ['shadow map size not allowed', (d) => { (light(d) as { shadowMapSize: number }).shadowMapSize = 1000; }],
    ['exposure out of range', (d) => { d.environment.exposureEv = 25; }],
    ['override value out of range', (d) => { d.shots.s!.overrides.l = { penumbra: 2 }; }],
  ])('rejects %s', (_n, corrupt) => {
    const d = lit();
    corrupt(d);
    expect(parseScene(JSON.stringify(d))).toMatchObject({ ok: false, reason: 'invalid' });
  });
  it.each(['constructor', 'toString'])('rejects an inherited name %s as an asset reference', (key) => {
    const d = lit();
    (d.nodes.m as { assetId: string }).assetId = key;
    expect(parseScene(JSON.stringify(d))).toMatchObject({ ok: false, reason: 'invalid' });
  });
  it('rejects a __proto__ asset key', () => {
    const d = lit();
    const text = JSON.stringify(d).replace('"assets":{', `"assets":{"__proto__":${JSON.stringify(d.assets[HASH_A])},`);
    expect(parseScene(text)).toMatchObject({ ok: false, reason: 'invalid' });
  });
});

describe('migration 1 to 2 on a larger document', () => {
  const t = (x: number) => ({ ...IDENTITY_TRANSFORM, position: { x, y: 0, z: 0 } });
  const v1node = (id: string, parentId: string | null, x: number) => ({
    id, kind: 'prop', name: id, parentId, transform: t(x), visible: true, shape: 'box', color: '#b8b8b8',
  });
  const v1 = {
    version: 1,
    metadata: { title: 'Big', author: 'a', created: 1, modified: 2 },
    nodes: { a: v1node('a', null, 1), b: v1node('b', 'a', 2), c: v1node('c', 'b', 3), d: v1node('d', null, 4) },
    nodeOrder: ['a', 'b', 'c', 'd'],
    shots: {
      s1: { id: 's1', name: 'One', notes: 'n', cameraId: null, overrides: { b: { transform: t(9), visible: false }, d: { visible: false } } },
      s2: { id: 's2', name: 'Two', notes: '', cameraId: null, overrides: {} },
    },
    shotOrder: ['s1', 's2'],
  };

  it('keeps every node, parent link, order, shot and override', () => {
    const r = parseScene(JSON.stringify(v1));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(Object.keys(r.doc.nodes)).toEqual(['a', 'b', 'c', 'd']);
    for (const [id, n] of Object.entries(v1.nodes)) expect(r.doc.nodes[id]).toMatchObject(n);
    expect(r.doc.nodeOrder).toEqual(v1.nodeOrder);
    expect(r.doc.shotOrder).toEqual(v1.shotOrder);
    expect(r.doc.shots).toEqual(v1.shots);
    expect(r.doc.metadata).toEqual(v1.metadata);
    expect(parseScene(serializeScene(r.doc))).toEqual({ ok: true, doc: r.doc });
  });
  it('does not run a migration on a version 2 document', () => {
    const d = createEmptyScene('T', 1);
    const boom: Migrations = { 1: () => { throw new Error('must not run'); } };
    expect(parseScene(JSON.stringify(d), boom)).toEqual({ ok: true, doc: d });
  });
  it('the default environment is frozen and documents get their own copy', () => {
    expect(Object.isFrozen(DEFAULT_ENVIRONMENT)).toBe(true);
    expect(Object.isFrozen(DEFAULT_ENVIRONMENT.source)).toBe(true);
    expect(Object.isFrozen(createEmptyScene('T', 1).environment)).toBe(false);
  });
});
