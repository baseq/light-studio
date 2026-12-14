import { describe, it, expect } from 'vitest';
import { enablePatches, produce, produceWithPatches } from 'immer';
import type { AssetEntry, CameraNode, LightNode, PropNode, SceneDocument, SceneNode, Shot, PlacedNode } from '../schema/types';
import { createCamera, createEmptyScene, createLight, createModel, createProp } from '../schema/factory';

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
const shot = (d: SceneDocument, id: string): Shot => {
  const s = d.shots[id];
  if (!s) throw new Error(`no shot ${id}`);
  return s;
};

import { IDENTITY_TRANSFORM } from '../schema/types';
import { newId } from '../schema/factory';
import { parseScene, serializeScene } from '../schema/parse';
import { childrenOf } from './tree';
import {
  addNode, addShot, applyToAllShots, duplicateNode, removeNode, removeShot,
  reparent, setTitle, setTransform, setVisible, updateNode,
  addAsset, pruneAssets, setEnvironment, referencedAssetIds, setActiveCamera, setTarget,
} from './edit';
import { aimRotation, forwardOf, yawOfRotation } from './aim';
import { resolveNode } from './resolve';
import type { Vec3 } from '../schema/types';
import { SOFTBOX_DEFAULTS } from '../light/modifiers/softbox';

// The undo history records Immer's patches: the no-op test below reads them as the store does.
enablePatches();

describe('scene edits', () => {
  it('adds and removes a subtree', () => {
    const d = scene();
    removeNode(d, 'A');
    expect(d.nodes).toEqual({});
    expect(d.nodeOrder).toEqual([]);
  });
  it('removal clears overrides and camera references', () => {
    const d = scene();
    shot(d, 's1').overrides.B = { visible: false };
    shot(d, 's1').cameraId = 'B';
    removeNode(d, 'B');
    expect(shot(d, 's1').overrides).toEqual({});
    expect(shot(d, 's1').cameraId).toBeNull();
  });
  it('addNode appends a node under an existing parent', () => {
    const d = scene();
    addNode(d, prop('C', 'B'));
    expect(d.nodeOrder).toEqual(['A', 'B', 'C']);
    expect(childrenOf(d, 'B')).toEqual(['C']);
  });
  it('addNode rejects duplicate ids, missing parents and blank names', () => {
    const d = scene();
    expect(() => addNode(d, prop('A', null))).toThrow();
    expect(() => addNode(d, prop('C', 'zzz'))).toThrow();
    expect(() => addNode(d, { ...prop('C', null), name: '  ' })).toThrow();
    expect(() => addNode(d, prop('__proto__', null))).toThrow();
    expect(d.nodeOrder).toEqual(['A', 'B']);
  });
  it('writes the base when no shot is active', () => {
    const d = scene();
    const t = { ...IDENTITY_TRANSFORM, position: { x: 1, y: 2, z: 3 } };
    setTransform(d, null, 'A', t);
    expect(node(d, 'A').transform).toEqual(t);
    expect(shot(d, 's1').overrides).toEqual({});
  });
  it('writes only the shot override when a shot is active', () => {
    const d = scene();
    const before = structuredClone(node(d, 'A').transform);
    const t = { ...IDENTITY_TRANSFORM, position: { x: 9, y: 0, z: 0 } };
    setTransform(d, 's1', 'A', t);
    expect(node(d, 'A').transform).toEqual(before);
    expect(shot(d, 's1').overrides.A).toEqual({ transform: t });
  });
  it('setVisible keeps other override keys', () => {
    const d = scene();
    const t = { ...IDENTITY_TRANSFORM, position: { x: 9, y: 0, z: 0 } };
    setTransform(d, 's1', 'A', t);
    setVisible(d, 's1', 'A', false);
    expect(shot(d, 's1').overrides.A).toEqual({ transform: t, visible: false });
    expect(node(d, 'A').visible).toBe(true);
  });
  it('applyToAllShots promotes the value and clears overrides', () => {
    const d = scene();
    addShot(d, { id: 's2', name: 'S2', notes: '', cameraId: null, overrides: {} }, 's1');
    setVisible(d, 's1', 'A', false);
    setVisible(d, 's2', 'A', true);
    applyToAllShots(d, 's1', 'A', 'visible');
    expect(node(d, 'A').visible).toBe(false);
    expect(shot(d, 's1').overrides).toEqual({});
    expect(shot(d, 's2').overrides).toEqual({});
  });
  it('applyToAllShots keeps other override keys', () => {
    const d = scene();
    setVisible(d, 's1', 'A', false);
    setTransform(d, 's1', 'A', { ...IDENTITY_TRANSFORM, position: { x: 1, y: 1, z: 1 } });
    applyToAllShots(d, 's1', 'A', 'visible');
    expect(Object.keys(shot(d, 's1').overrides.A ?? {})).toEqual(['transform']);
  });
  it('addShot copies overrides deeply', () => {
    const d = scene();
    setVisible(d, 's1', 'A', false);
    addShot(d, { id: 's2', name: 'S2', notes: '', cameraId: null, overrides: {} }, 's1');
    setVisible(d, 's2', 'A', true);
    expect(shot(d, 's1').overrides.A).toEqual({ visible: false });
    expect(d.shotOrder).toEqual(['s1', 's2']);
  });
  it('removeShot removes the shot and its order entry', () => {
    const d = scene();
    removeShot(d, 's1');
    expect(d.shots).toEqual({});
    expect(d.shotOrder).toEqual([]);
  });
  it('refuses to parent a node under its own descendant', () => {
    expect(() => reparent(scene(), 'A', 'B', IDENTITY_TRANSFORM)).toThrow();
    expect(() => reparent(scene(), 'A', 'A', IDENTITY_TRANSFORM)).toThrow();
  });
  it('reparents and stores the given local transform', () => {
    const d = scene();
    const t = { ...IDENTITY_TRANSFORM, position: { x: 4, y: 0, z: 0 } };
    reparent(d, 'B', null, t);
    expect(node(d, 'B').parentId).toBeNull();
    expect(node(d, 'B').transform).toEqual(t);
  });
  it('duplicates a subtree with new ids', () => {
    const d = scene();
    let n = 0;
    const id = duplicateNode(d, 'A', () => `new${n++}`);
    expect(node(d, id).name).toBe('A copy');
    expect(node(d, id).transform.position.x).toBe(node(d, 'A').transform.position.x + 0.5);
    expect(childrenOf(d, id)).toHaveLength(1);
    expect(Object.keys(d.nodes)).toHaveLength(4);
  });
  it('updateNode updates name and colour', () => {
    const d = scene();
    updateNode(d, null, 'A', { name: 'Wall', color: '#FF00aa' });
    expect(node(d, 'A')).toMatchObject({ name: 'Wall', color: '#FF00aa' });
  });
  it('updateNode writing values equal to the current ones changes nothing (no undo step), objects included', () => {
    // A browser can send a colour pick's change twice (WebKit sends another when the field loses focus): the repeat must add no undo step.
    const d0 = produce(scene(), (d) => {
      addNode(d, { ...createLight('spot', 'L'), id: 'L' });
      updateNode(d, null, 'L', { gel: { kind: 'custom', color: '#00ff00' } });
    });
    const [, patches] = produceWithPatches(d0, (d) => {
      updateNode(d, null, 'L', { gel: { kind: 'custom', color: '#00ff00' }, name: 'L' });
      updateNode(d, null, 'L', { transform: structuredClone((d0.nodes.L as LightNode).transform) });
    });
    expect(patches).toEqual([]);
    const [, changed] = produceWithPatches(d0, (d) => updateNode(d, null, 'L', { gel: { kind: 'custom', color: '#0000ff' } }));
    expect(changed).toHaveLength(1);
  });
  it('updateNode rejects a whitespace-only name and a bad colour, changing nothing', () => {
    const d = scene();
    const before = structuredClone(d);
    expect(() => updateNode(d, null, 'A', { name: '   ' })).toThrow();
    expect(() => updateNode(d, null, 'A', { color: 'red' })).toThrow();
    expect(() => updateNode(d, null, 'A', { color: '#12345' })).toThrow();
    expect(() => updateNode(d, null, 'A', { name: 'ok', color: 'nope' })).toThrow();
    expect(d).toEqual(before);
  });
  it('every edit leaves a document that still parses', () => {
    const d = scene();
    duplicateNode(d, 'A', newId);
    removeNode(d, 'B');
    expect(parseScene(serializeScene(d)).ok).toBe(true);
  });
  it.each([
    [() => removeNode(scene(), 'zzz')],
    [() => removeNode(scene(), 'constructor')],
    [() => setTransform(scene(), 'nope', 'A', IDENTITY_TRANSFORM)],
    [() => setTransform(scene(), 'constructor', 'A', IDENTITY_TRANSFORM)],
    [() => setVisible(scene(), null, 'toString', true)],
    [() => updateNode(scene(), null, 'zzz', { name: 'x' })],
    [() => reparent(scene(), 'B', 'zzz', IDENTITY_TRANSFORM)],
    [() => duplicateNode(scene(), 'zzz', newId)],
    [() => applyToAllShots(scene(), 'nope', 'A', 'visible')],
    [() => addShot(scene(), { id: 's2', name: 'S2', notes: '', cameraId: null, overrides: {} }, 'nope')],
    [() => removeShot(scene(), 'constructor')],
  ])('throws on unknown ids', (fn) => {
    expect(fn).toThrow();
  });
  it('addShot rejects overrides of unknown nodes and unknown cameras, writing nothing', () => {
    const d = scene();
    const bad = (extra: Partial<Shot>): Shot => ({ id: 's2', name: 'S2', notes: '', cameraId: null, overrides: {}, ...extra });
    expect(() => addShot(d, bad({ overrides: { ghost: { visible: false } } }), null)).toThrow();
    expect(() => addShot(d, bad({ overrides: { constructor: { visible: false } } }), null)).toThrow();
    expect(() => addShot(d, bad({ cameraId: 'ghost' }), null)).toThrow();
    expect(d.shotOrder).toEqual(['s1']);
    expect(Object.keys(d.shots)).toEqual(['s1']);
    addShot(d, bad({ cameraId: 'B', overrides: { A: { visible: false } } }), null);
    expect(parseScene(serializeScene(d)).ok).toBe(true);
  });
});

describe('scene edits inside Immer produce', () => {
  const moved = { ...IDENTITY_TRANSFORM, position: { x: 2, y: 0, z: 0 } };
  it('duplicateNode copies draft nodes', () => {
    let n = 0;
    const out = produce(scene(), (d) => {
      duplicateNode(d, 'A', () => `n${n++}`);
    });
    expect(out.nodeOrder).toHaveLength(4);
    expect(out.nodes.n0?.name).toBe('A copy');
    expect(parseScene(serializeScene(out)).ok).toBe(true);
  });
  it('addShot copies draft overrides', () => {
    const base = scene();
    setVisible(base, 's1', 'A', false);
    const out = produce(base, (d) => {
      addShot(d, { id: 's2', name: 'S2', notes: '', cameraId: null, overrides: {} }, 's1');
    });
    expect(out.shots.s2?.overrides).toEqual({ A: { visible: false } });
    expect(out.shots.s2?.overrides).not.toBe(out.shots.s1?.overrides);
  });
  it('applyToAllShots promotes a draft transform', () => {
    const base = scene();
    setTransform(base, 's1', 'A', moved);
    const out = produce(base, (d) => {
      applyToAllShots(d, 's1', 'A', 'transform');
    });
    expect((out.nodes.A as PlacedNode | undefined)?.transform).toEqual(moved);
    expect(out.shots.s1?.overrides).toEqual({});
  });
  it('setTransform and reparent accept values read from the draft', () => {
    const out = produce(scene(), (d) => {
      const t = node(d, 'A').transform;
      setTransform(d, 's1', 'B', t);
      reparent(d, 'B', null, node(d, 'A').transform);
    });
    expect(out.shots.s1?.overrides.B).toEqual({ transform: (scene().nodes.A as PlacedNode | undefined)?.transform });
    expect(out.nodes.B?.parentId).toBeNull();
    expect((out.nodes.B as PlacedNode | undefined)?.transform).toEqual((out.nodes.A as PlacedNode | undefined)?.transform);
  });
});

describe('setTitle', () => {
  it('changes the scene title under Immer', () => {
    const out = produce(scene(), (d) => setTitle(d, 'Kitchen'));
    expect(out.metadata.title).toBe('Kitchen');
  });
  it.each(['', '   '])('rejects a blank title %j and changes nothing', (title) => {
    const before = scene();
    expect(() => produce(before, (d) => setTitle(d, title))).toThrow('Name must not be blank');
    expect(before.metadata.title).toBe('T');
  });
});

// Later milestones add overridable fields. Copying and promoting must handle a field nobody listed by hand.
describe('override handling is generic over the override keys', () => {
  const future = { color: '#ff0000', extra: { nested: { deep: [1, 2] } } } as unknown as NonNullable<Shot['overrides'][string]>;
  it('addShot copies every override field deeply, also on an Immer draft', () => {
    const base = scene();
    base.shots.s1!.overrides.A = { visible: false, ...future };
    const d = produce(base, (draft) => {
      addShot(draft, { id: 's2', name: 'S2', notes: '', cameraId: null, overrides: {} }, 's1');
    });
    const copied = shot(d, 's2').overrides.A as unknown as Record<string, unknown>;
    expect(copied).toEqual({ visible: false, color: '#ff0000', extra: { nested: { deep: [1, 2] } } });
    expect(copied.extra).not.toBe((shot(d, 's1').overrides.A as unknown as Record<string, unknown>).extra);
  });
  it('applyToAllShots promotes any overridden field to the base node', () => {
    const d = scene();
    d.shots.s1!.overrides.A = { ...future };
    const next = produce(d, (draft) => applyToAllShots(draft, 's1', 'A', 'color' as keyof NonNullable<Shot['overrides'][string]>));
    expect((node(next, 'A') as PropNode).color).toBe('#ff0000');
    expect(Object.keys(shot(next, 's1').overrides.A ?? {})).toEqual(['extra']);
  });
});

describe('transforms are validated before they are written', () => {
  const bad: [string, (t: typeof IDENTITY_TRANSFORM) => void][] = [
    ['NaN position', (t) => void (t.position.x = NaN)],
    ['Infinity position', (t) => void (t.position.z = Infinity)],
    ['NaN rotation', (t) => void (t.rotation.w = NaN)],
    ['-Infinity rotation', (t) => void (t.rotation.y = -Infinity)],
    ['NaN scale', (t) => void (t.scale.y = NaN)],
    ['scale below the minimum', (t) => void (t.scale.x = 0.0005)],
    ['zero scale', (t) => void (t.scale.z = 0)],
    ['negative scale', (t) => void (t.scale.x = -1)],
  ];
  const broken = (mutate: (t: typeof IDENTITY_TRANSFORM) => void) => {
    const t = { position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 }, scale: { x: 1, y: 1, z: 1 } };
    mutate(t);
    return t;
  };
  it.each(bad)('setTransform refuses a %s and writes nothing', (_, mutate) => {
    for (const shotId of [null, 's1']) {
      const d = scene();
      const before = JSON.stringify(d);
      expect(() => setTransform(d, shotId, 'A', broken(mutate))).toThrow();
      expect(JSON.stringify(d)).toBe(before);
    }
  });
  it.each(bad)('reparent refuses a %s and writes nothing', (_, mutate) => {
    const d = scene();
    const before = JSON.stringify(d);
    expect(() => reparent(d, 'B', null, broken(mutate))).toThrow();
    expect(JSON.stringify(d)).toBe(before);
  });
  it('accepts the minimum scale', () => {
    const d = scene();
    setTransform(d, null, 'A', broken((t) => void (t.scale.x = 0.001)));
    expect(node(d, 'A').transform.scale.x).toBe(0.001);
  });
});

const HASH_A = 'a'.repeat(64);
const HASH_B = 'b'.repeat(64);
const HASH_H = 'c'.repeat(64);
const asset = (id: string, kind: 'model' | 'hdri' = 'model'): AssetEntry =>
  ({ id, kind, name: 'x', ext: kind === 'model' ? 'glb' : 'hdr', bytes: 10 });

/** Light 'l', prop 'p', model 'm' (asset HASH_A) and shot 's'. */
function lit(): SceneDocument {
  const d = createEmptyScene('T', 1000);
  d.assets[HASH_A] = asset(HASH_A);
  d.assets[HASH_H] = asset(HASH_H, 'hdri');
  for (const n of [{ ...createLight('spot', 'Key'), id: 'l' }, prop('p', null), { ...createModel(HASH_A, 'Chair'), id: 'm' }]) {
    d.nodes[n.id] = n;
    d.nodeOrder.push(n.id);
  }
  d.shots.s = { id: 's', name: 'S', notes: '', cameraId: null, overrides: {} };
  d.shotOrder.push('s');
  return d;
}

describe('version 2 edits', () => {
  it('updateNode writes overridable keys to the active shot and others to the base', () => {
    const d = lit();
    updateNode(d, 's', 'l', { intensity: 50, name: 'Key' });
    expect(d.shots.s!.overrides.l).toEqual({ intensity: 50 });
    expect((node(d, 'l') as { intensity: number }).intensity).toBe(1000);
    expect(node(d, 'l').name).toBe('Key');
  });
  it('a gel is a light field a shot may override, like the colour temperature', () => {
    const d = lit();
    updateNode(d, 's', 'l', { gel: { kind: 'named', id: 'ctb-full' } });
    expect(d.shots.s!.overrides.l).toEqual({ gel: { kind: 'named', id: 'ctb-full' } });
    expect(node(d, 'l')).toMatchObject({ gel: { kind: 'none' } });
    updateNode(d, null, 'l', { gel: { kind: 'custom', color: '#ff0000' } });
    expect(node(d, 'l')).toMatchObject({ gel: { kind: 'custom', color: '#ff0000' } });
  });
  it('updateNode writes overridable keys to the base when there is no shot', () => {
    const d = lit();
    updateNode(d, null, 'l', { intensity: 50 });
    expect((node(d, 'l') as { intensity: number }).intensity).toBe(50);
    expect(d.shots.s!.overrides).toEqual({});
  });
  it.each<[string, string, Record<string, unknown>]>([
    ['a key the kind does not have', 'p', { intensity: 5 }],
    ['an identity key', 'l', { id: 'x' }],
    ['a kind key', 'l', { kind: 'prop' }],
    ['a parent key', 'l', { parentId: null }],
    ['an invalid value', 'l', { colorKelvin: 99 }],
    ['a non-finite value', 'l', { intensity: Number.NaN }],
    ['a bad transform', 'l', { transform: { ...IDENTITY_TRANSFORM, scale: { x: 0, y: 1, z: 1 } } }],
    ['a blank name', 'l', { name: '  ' }],
    ['a prototype key', 'l', JSON.parse('{"__proto__":1}') as Record<string, unknown>],
    ['an unknown model asset', 'm', { assetId: HASH_B }],
    ['an hdri asset on a model', 'm', { assetId: HASH_H }],
    ['one bad key among good ones', 'l', { name: 'ok', coneDeg: 500 }],
    ['an unknown gel', 'l', { gel: { kind: 'named', id: 'cto-double' } }],
    ['a malformed gel colour', 'l', { gel: { kind: 'custom', color: '#ffff' } }],
    ['a gel on a prop', 'p', { gel: { kind: 'none' } }],
  ])('updateNode refuses %s and changes nothing', (_n, id, patch) => {
    const d = lit();
    const before = structuredClone(d);
    expect(() => updateNode(d, 's', id, patch)).toThrow();
    expect(() => updateNode(d, null, id, patch)).toThrow();
    expect(d).toEqual(before);
  });
  it('updateNode swaps a model to another known model asset', () => {
    const d = lit();
    addAsset(d, asset(HASH_B));
    updateNode(d, null, 'm', { assetId: HASH_B });
    expect(node(d, 'm')).toMatchObject({ assetId: HASH_B });
    expect(parseScene(serializeScene(d)).ok).toBe(true);
  });
  it('updateNode stores only schema fields, so a round trip is exact', () => {
    const d = lit();
    const t = { ...IDENTITY_TRANSFORM, extra: 1 } as unknown as typeof IDENTITY_TRANSFORM;
    updateNode(d, null, 'l', { transform: t });
    updateNode(d, 's', 'p', { transform: t });
    expect(node(d, 'l').transform).toEqual(IDENTITY_TRANSFORM);
    expect(d.shots.s!.overrides.p!.transform).toEqual(IDENTITY_TRANSFORM);
    expect(parseScene(serializeScene(d))).toEqual({ ok: true, doc: d });
  });
  it('updateNode refuses an unknown shot even when no key is overridable', () => {
    const d = lit();
    expect(() => updateNode(d, 'nope', 'l', { name: 'K' })).toThrow();
    expect(node(d, 'l').name).toBe('Key');
  });
  it('updateNode refuses an unknown shot before writing', () => {
    const d = lit();
    const before = structuredClone(d);
    expect(() => updateNode(d, 'nope', 'l', { name: 'K', intensity: 5 })).toThrow();
    expect(d).toEqual(before);
  });
  it('updateNode works on an Immer draft', () => {
    const next = produce(lit(), (draft) => updateNode(draft, 's', 'l', { coneDeg: 30, transform: IDENTITY_TRANSFORM }));
    expect(next.shots.s!.overrides.l).toEqual({ coneDeg: 30, transform: IDENTITY_TRANSFORM });
    expect(next.shots.s!.overrides.l!.transform).not.toBe(IDENTITY_TRANSFORM);
  });
  it('addAsset adds once and ignores a repeat; it refuses a bad id', () => {
    const d = lit();
    addAsset(d, asset(HASH_B, 'hdri'));
    addAsset(d, { ...asset(HASH_B, 'hdri'), name: 'other' });
    expect(d.assets[HASH_B]!.name).toBe('x');
    expect(() => addAsset(d, asset('short'))).toThrow();
    expect(() => addAsset(d, asset('__proto__'))).toThrow();
  });
  it('pruneAssets removes only unreferenced entries', () => {
    const d = lit();
    addAsset(d, asset(HASH_B, 'hdri'));
    expect(pruneAssets(d).sort()).toEqual([HASH_B, HASH_H]);
    expect(Object.keys(d.assets)).toEqual([HASH_A]);
  });
  it('an environment asset counts as referenced', () => {
    const d = createEmptyScene('T', 1);
    addAsset(d, asset(HASH_B, 'hdri'));
    setEnvironment(d, { source: { kind: 'asset', assetId: HASH_B } });
    expect(referencedAssetIds(d)).toEqual([HASH_B]);
    expect(pruneAssets(d)).toEqual([]);
  });
  it('setEnvironment refuses bad values and unknown or wrong-kind assets, changing nothing', () => {
    const d = lit();
    const before = structuredClone(d);
    expect(() => setEnvironment(d, { exposureEv: 25 })).toThrow();
    expect(() => setEnvironment(d, { source: { kind: 'asset', assetId: HASH_B } })).toThrow();
    expect(() => setEnvironment(d, { source: { kind: 'asset', assetId: HASH_A } })).toThrow();
    expect(d).toEqual(before);
  });
  it('duplicating a model shares its asset, and duplicating a light copies it', () => {
    const d = lit();
    const copy = duplicateNode(d, 'm', newId);
    expect(node(d, copy)).toMatchObject({ kind: 'model', assetId: HASH_A });
    const lightCopy = duplicateNode(d, 'l', newId);
    expect(node(d, lightCopy)).toMatchObject({ kind: 'light', lightType: 'spot', intensity: 1000 });
    expect(node(d, lightCopy).transform).not.toBe(node(d, 'l').transform);
    updateNode(d, null, 'l', { gel: { kind: 'custom', color: '#00ff00' } });
    const gelled = duplicateNode(d, 'l', newId);
    expect(node(d, gelled)).toMatchObject({ gel: { kind: 'custom', color: '#00ff00' } });
    expect((node(d, gelled) as { gel: object }).gel).not.toBe((node(d, 'l') as { gel: object }).gel);
  });
  it('removeNode leaves assets untouched', () => {
    const d = lit();
    removeNode(d, 'm');
    expect(Object.keys(d.assets).sort()).toEqual([HASH_A, HASH_H]);
  });
  it('addNode refuses a model whose asset is unknown', () => {
    const d = lit();
    expect(() => addNode(d, createModel(HASH_B, 'x'))).toThrow();
  });
  it('addNode refuses a model whose asset is an hdri, changing nothing', () => {
    const d = lit();
    const before = structuredClone(d);
    expect(() => addNode(d, createModel(HASH_H, 'x'))).toThrow('Not a known model asset');
    expect(d).toEqual(before);
  });
  it('every edit leaves a document that still parses', () => {
    const d = lit();
    updateNode(d, 's', 'l', { intensity: 5, name: 'K' });
    addAsset(d, asset(HASH_B, 'hdri'));
    setEnvironment(d, { source: { kind: 'asset', assetId: HASH_B }, exposureEv: 10 });
    duplicateNode(d, 'm', newId);
    duplicateNode(d, 'l', newId);
    removeNode(d, 'p');
    expect(parseScene(serializeScene(d))).toEqual({ ok: true, doc: d });
  });
});

describe('cameras', () => {
  /** Box 'A' with camera 'C2' under it, cameras 'C1' and 'C3' at the root, in node order C1, A, C2, C3; C2 active; shot 's1'. */
  function rig(): SceneDocument {
    const d = scene();
    const cam = (id: string, parentId: string | null): CameraNode => ({ ...createCamera(id), id, parentId });
    d.nodeOrder = [];
    d.nodes = {};
    for (const n of [cam('C1', null), prop('A', null), cam('C2', 'A'), cam('C3', null)]) {
      d.nodes[n.id] = n;
      d.nodeOrder.push(n.id);
    }
    d.activeCameraId = 'C2';
    return d;
  }
  const cameraNode = (d: SceneDocument, id: string) => node(d, id) as CameraNode;

  it('removing the active camera makes the first remaining camera in node order active', () => {
    const d = rig();
    removeNode(d, 'C2');
    expect(d.activeCameraId).toBe('C1');
    removeNode(d, 'C1');
    expect(d.activeCameraId).toBe('C3');
    removeNode(d, 'C3');
    expect(d.activeCameraId).toBeNull();
    expect(parseScene(serializeScene(d)).ok).toBe(true);
  });
  it('removing a parent of the active camera removes it too, and picks the next camera', () => {
    const d = rig();
    removeNode(d, 'A');
    expect(d.activeCameraId).toBe('C1');
  });
  it('removing another node keeps the active camera', () => {
    const d = rig();
    removeNode(d, 'C3');
    expect(d.activeCameraId).toBe('C2');
  });
  it('removing the active camera follows the node order, not the order the nodes were stored in', () => {
    const d = rig();
    d.nodeOrder = ['C3', 'A', 'C2', 'C1'];
    removeNode(d, 'C2');
    expect(d.activeCameraId).toBe('C3');
  });
  it('setActiveCamera makes a camera active, or none', () => {
    const d = rig();
    setActiveCamera(d, 'C3');
    expect(d.activeCameraId).toBe('C3');
    setActiveCamera(d, null);
    expect(d.activeCameraId).toBeNull();
  });
  it.each(['A', 'ghost', 'constructor', '__proto__'])('setActiveCamera refuses %s, which is not a camera node, changing nothing', (id) => {
    const d = rig();
    expect(() => setActiveCamera(d, id)).toThrow();
    expect(d.activeCameraId).toBe('C2');
  });
  it('duplicating a camera copies it, and the copy is not made active', () => {
    const d = rig();
    const id = duplicateNode(d, 'C2', () => 'C2b');
    expect(node(d, id)).toEqual({ ...cameraNode(d, 'C2'), id: 'C2b', name: 'C2 copy', transform: { ...cameraNode(d, 'C2').transform, position: { x: 0.5, y: 1.6, z: 4 } } });
    expect(d.activeCameraId).toBe('C2');
    expect(parseScene(serializeScene(d)).ok).toBe(true);
  });
  it('a camera key edited in a shot goes to the override; the sensor goes to the base', () => {
    const d = rig();
    updateNode(d, 's1', 'C1', { focalLength: 85, fNumber: 1.4, focusDistance: 2, iso: 400, shutterAngle: 90, ndStops: 1, frameGuide: '2.39:1', frameRate: 25, sensorWidth: 30 });
    expect(shot(d, 's1').overrides.C1).toEqual({ focalLength: 85, fNumber: 1.4, focusDistance: 2, iso: 400, shutterAngle: 90, ndStops: 1, frameGuide: '2.39:1' });
    expect(cameraNode(d, 'C1')).toMatchObject({ focalLength: 35, frameRate: 25, sensorWidth: 30 });
    expect(parseScene(serializeScene(d))).toEqual({ ok: true, doc: d });
  });
  it.each<[string, unknown]>([
    ['focalLength', 7], ['focalLength', 401], ['fNumber', 0.9], ['fNumber', 33], ['focusDistance', 0.05], ['focusDistance', 1001],
    ['iso', 25], ['iso', 51200], ['shutterAngle', 0], ['shutterAngle', 361], ['frameRate', 0], ['frameRate', 121],
    ['ndStops', -1], ['ndStops', 11], ['sensorWidth', 3], ['sensorHeight', 71], ['frameGuide', '1:1'], ['sensorPreset', 'imax'], ['focalLength', NaN],
  ])('updateNode refuses %s = %s on a camera, changing nothing', (key, value) => {
    const d = rig();
    const before = structuredClone(d);
    expect(() => updateNode(d, null, 'C1', { [key]: value })).toThrow();
    expect(d).toEqual(before);
  });
  it('a camera has no light, prop or shadow fields', () => {
    const d = rig();
    for (const patch of [{ intensity: 5 }, { color: '#ffffff' }, { castShadow: false }, { assetId: 'x' }]) expect(() => updateNode(d, null, 'C1', patch)).toThrow();
  });
  it('a light has no camera fields', () => {
    const d = rig();
    addNode(d, { ...createLight('spot', 'L'), id: 'L' });
    expect(() => updateNode(d, 's1', 'L', { focalLength: 50 })).toThrow();
  });
  it('choosing a sensor preset sets the width and height', () => {
    const d = rig();
    updateNode(d, null, 'C1', { sensorPreset: 'super-35' });
    expect(cameraNode(d, 'C1')).toMatchObject({ sensorPreset: 'super-35', sensorWidth: 24.89, sensorHeight: 18.66 });
    updateNode(d, null, 'C1', { sensorPreset: 'micro-four-thirds' });
    expect(cameraNode(d, 'C1')).toMatchObject({ sensorPreset: 'micro-four-thirds', sensorWidth: 17.3, sensorHeight: 13 });
    updateNode(d, null, 'C1', { sensorPreset: 'full-frame' });
    expect(cameraNode(d, 'C1')).toMatchObject({ sensorPreset: 'full-frame', sensorWidth: 36, sensorHeight: 24 });
  });
  it('choosing custom keeps the width and height', () => {
    const d = rig();
    updateNode(d, null, 'C1', { sensorPreset: 'super-35' });
    updateNode(d, null, 'C1', { sensorPreset: 'custom' });
    expect(cameraNode(d, 'C1')).toMatchObject({ sensorPreset: 'custom', sensorWidth: 24.89, sensorHeight: 18.66 });
  });
  it('editing the width or the height switches the preset to custom', () => {
    const d = rig();
    updateNode(d, null, 'C1', { sensorWidth: 30 });
    expect(cameraNode(d, 'C1')).toMatchObject({ sensorPreset: 'custom', sensorWidth: 30, sensorHeight: 24 });
    updateNode(d, null, 'C1', { sensorPreset: 'full-frame' });
    updateNode(d, null, 'C1', { sensorHeight: 20 });
    expect(cameraNode(d, 'C1')).toMatchObject({ sensorPreset: 'custom', sensorWidth: 36, sensorHeight: 20 });
  });
  it('a preset chosen together with a width and height that differ from it is refused, changing nothing', () => {
    const d = rig();
    const before = structuredClone(d);
    expect(() => updateNode(d, null, 'C1', { sensorPreset: 'super-35', sensorWidth: 30 })).toThrow();
    expect(d).toEqual(before);
  });
  it('camera edits work on an Immer draft', () => {
    const d = produce(rig(), (draft) => {
      updateNode(draft, null, 'C1', { sensorPreset: 'super-35', focalLength: 50 });
      duplicateNode(draft, 'C1', () => 'C1b');
      setActiveCamera(draft, 'C1b');
      removeNode(draft, 'C1b');
    });
    expect(d.activeCameraId).toBe('C1');
    expect(cameraNode(d, 'C1')).toMatchObject({ sensorWidth: 24.89, focalLength: 50 });
  });
});

describe('aiming (M3 Task 4)', () => {
  /** A spot 'L' at (0, 2.4, 0), a sun 'S', a camera 'C' at (0, 1.6, 4), a box 'B', and shot 's1'. */
  function aimRig(): SceneDocument {
    const d = createEmptyScene('T', 1);
    const nodes: SceneNode[] = [
      { ...createLight('spot', 'Key'), id: 'L', transform: { ...IDENTITY_TRANSFORM, position: { x: 0, y: 2.4, z: 0 } } },
      { ...createLight('sun', 'Sun'), id: 'S', transform: { ...IDENTITY_TRANSFORM, position: { x: 3, y: 4, z: 3 } } },
      { ...createCamera('Cam'), id: 'C' },
      { ...createProp('box', 'Box'), id: 'B' },
    ];
    for (const n of nodes) addNode(d, n);
    d.shots.s1 = { id: 's1', name: 'S1', notes: '', cameraId: null, overrides: {} };
    d.shotOrder.push('s1');
    return d;
  }
  const aimOf = (n: SceneNode) => forwardOf((n as PlacedNode).transform.rotation);
  /** The unit direction from a node's position to its target. */
  const towards = (p: Vec3, t: Vec3) => {
    const l = Math.hypot(t.x - p.x, t.y - p.y, t.z - p.z);
    return { x: (t.x - p.x) / l, y: (t.y - p.y) / l, z: (t.z - p.z) / l };
  };
  const expectPointsAt = (n: SceneNode, t: Vec3) => {
    const f = aimOf(n);
    const d = towards((n as PlacedNode).transform.position, t);
    expect(f.x).toBeCloseTo(d.x, 9);
    expect(f.y).toBeCloseTo(d.y, 9);
    expect(f.z).toBeCloseTo(d.z, 9);
  };
  const targetOf = (n: SceneNode) => (n.kind === 'light' || n.kind === 'camera' ? n.target : undefined);

  it('setTarget sets the target and turns the light to it; null frees it and keeps its rotation', () => {
    const d = aimRig();
    const t = { x: 2.9, y: 1.6, z: 0 };
    setTarget(d, null, 'L', t);
    expect(targetOf(node(d, 'L'))).toEqual(t);
    expectPointsAt(node(d, 'L'), t);
    const rotation = { ...node(d, 'L').transform.rotation };
    setTarget(d, null, 'L', null);
    expect(targetOf(node(d, 'L'))).toBeNull();
    expect(node(d, 'L').transform.rotation).toEqual(rotation);
  });

  it('setTarget aims a camera too', () => {
    const d = aimRig();
    setTarget(d, null, 'C', { x: 1, y: 1, z: 0 });
    expectPointsAt(node(d, 'C'), { x: 1, y: 1, z: 0 });
  });

  it('setTarget does nothing to a sun (it keeps its sky placement), and refuses a prop or a non-finite point without writing', () => {
    const d = aimRig();
    const before = structuredClone(d);
    setTarget(d, null, 'S', { x: 0, y: 0, z: 0 });
    expect(d).toEqual(before);
    expect(() => setTarget(d, null, 'B', { x: 0, y: 0, z: 0 })).toThrow();
    expect(() => setTarget(d, null, 'L', { x: Number.NaN, y: 0, z: 0 })).toThrow();
    expect(d).toEqual(before);
  });

  it('a target at the light itself, or straight below it, gives a finite rotation (review focus: degenerate aim)', () => {
    const d = aimRig();
    setTarget(d, null, 'L', { x: 0, y: 2.4, z: 0 });
    expect(Object.values(node(d, 'L').transform.rotation).every(Number.isFinite)).toBe(true);
    setTarget(d, null, 'L', { x: 0, y: 0, z: 0 });
    const f = aimOf(node(d, 'L'));
    expect((Math.asin(f.y) * 180) / Math.PI).toBeCloseTo(-89.5, 9);
    expect(parseScene(serializeScene(d)).ok).toBe(true);
  });

  it('moving an aimed light keeps it pointed at its target', () => {
    const d = aimRig();
    const t = { x: 2, y: 1.6, z: -1 };
    setTarget(d, null, 'L', t);
    const moved = { ...node(d, 'L').transform, position: { x: -1, y: 3, z: 2 } };
    setTransform(d, null, 'L', moved);
    expect(node(d, 'L').transform.position).toEqual({ x: -1, y: 3, z: 2 });
    expect(targetOf(node(d, 'L'))).toEqual(t);
    expectPointsAt(node(d, 'L'), t);
  });

  it('a move whose rotation was already turned to the target (a live drag) stays aimed', () => {
    const d = aimRig();
    const t = { x: 2, y: 1.6, z: -1 };
    setTarget(d, null, 'L', t);
    const position = { x: 1, y: 2, z: 3 };
    setTransform(d, null, 'L', { ...node(d, 'L').transform, position, rotation: aimRotation(position, t) });
    expect(targetOf(node(d, 'L'))).toEqual(t);
    expectPointsAt(node(d, 'L'), t);
  });

  it('a direct turn of an aimed light changes nothing (no patches) and keeps its target', () => {
    // Aims stay until Release aim (aim-lock design, rule 1).
    const d0 = produce(aimRig(), (d) => setTarget(d, null, 'L', { x: 2, y: 1.6, z: -1 }));
    const turned = { x: 0, y: Math.sin(0.3), z: 0, w: Math.cos(0.3) };
    const [d1, patches] = produceWithPatches(d0, (d) => setTransform(d, null, 'L', { ...node(d0, 'L').transform, rotation: turned }));
    expect(patches).toEqual([]);
    expect(targetOf(node(d1, 'L'))).toEqual({ x: 2, y: 1.6, z: -1 });
  });

  it('a turn and a move together keep the aim, aimed from the new position', () => {
    const d = aimRig();
    const t = { x: 2, y: 1.6, z: -1 };
    setTarget(d, null, 'L', t);
    const turned = { x: 0, y: Math.sin(0.3), z: 0, w: Math.cos(0.3) };
    setTransform(d, null, 'L', { ...node(d, 'L').transform, position: { x: -1, y: 2, z: 2 }, rotation: turned });
    expect(targetOf(node(d, 'L'))).toEqual(t);
    expect(node(d, 'L').transform.position).toEqual({ x: -1, y: 2, z: 2 });
    expectPointsAt(node(d, 'L'), t);
  });

  it('in a shot, a moved and turned aimed light re-aims from the shot position and keeps the shot target', () => {
    const d = aimRig();
    const t = { x: 0, y: 1, z: 0 };
    setTarget(d, 's1', 'L', t);
    const turned = { x: 0, y: Math.sin(0.4), z: 0, w: Math.cos(0.4) };
    const seen0 = resolveNode(d, 's1', 'L') as PlacedNode;
    setTransform(d, 's1', 'L', { ...seen0.transform, position: { x: 3, y: 2, z: 1 }, rotation: turned });
    const seen = resolveNode(d, 's1', 'L') as PlacedNode;
    expect(targetOf(seen)).toEqual(t);
    expectPointsAt(seen, t);
  });

  it('a free light moves as before (its rotation is not touched)', () => {
    const d = aimRig();
    const t = { ...node(d, 'L').transform, position: { x: 5, y: 1, z: 5 } };
    setTransform(d, null, 'L', t);
    expect(node(d, 'L').transform).toEqual(t);
    expect(targetOf(node(d, 'L'))).toBeNull();
  });

  it('in a shot that overrides the position, the aim is computed from the overridden position and written to the shot', () => {
    const d = aimRig();
    const baseTransform = structuredClone(node(d, 'L').transform);
    const shotPosition = { x: 4, y: 3, z: 0 };
    setTransform(d, 's1', 'L', { ...baseTransform, position: shotPosition });
    const t = { x: 0, y: 1, z: 0 };
    setTarget(d, 's1', 'L', t);
    // The base node is untouched: free, where it was.
    expect(node(d, 'L').transform).toEqual(baseTransform);
    expect(targetOf(node(d, 'L'))).toBeNull();
    // The shot holds the target and the rotation aimed from the shot's position.
    const o = shot(d, 's1').overrides.L!;
    expect(o.target).toEqual(t);
    expect(o.transform!.position).toEqual(shotPosition);
    const seen = resolveNode(d, 's1', 'L') as PlacedNode;
    expectPointsAt(seen, t);
    // A move in the shot keeps it aimed there.
    setTransform(d, 's1', 'L', { ...seen.transform, position: { x: 4, y: 2, z: 2 } });
    expectPointsAt(resolveNode(d, 's1', 'L'), t);
    expect(node(d, 'L').transform).toEqual(baseTransform);
  });

  it('duplicating an aimed light gives the copy its own target, and the copy stays aimed at it', () => {
    const d = aimRig();
    setTarget(d, null, 'L', { x: 2, y: 1.6, z: -1 });
    duplicateNode(d, 'L', () => 'L2');
    const copy = node(d, 'L2');
    expect(targetOf(copy)).toEqual({ x: 2, y: 1.6, z: -1 });
    expect(targetOf(copy)).not.toBe(targetOf(node(d, 'L')));
    expectPointsAt(copy, { x: 2, y: 1.6, z: -1 });
  });

  it('moving under a new parent frees an aimed light (its target was in the old parent’s space)', () => {
    const d = aimRig();
    setTarget(d, null, 'L', { x: 2, y: 1.6, z: -1 });
    reparent(d, 'L', 'B', node(d, 'L').transform);
    expect(targetOf(node(d, 'L'))).toBeNull();
  });

  it('aiming works on an Immer draft', () => {
    const d = produce(aimRig(), (draft) => {
      setTarget(draft, null, 'L', { x: 1, y: 0, z: 1 });
      setTransform(draft, null, 'L', { ...(draft.nodes.L as PlacedNode).transform, position: { x: 0, y: 3, z: 0 } });
    });
    expectPointsAt(node(d, 'L'), { x: 1, y: 0, z: 1 });
  });
});

describe('aiming: fix round 1 (review I-1, M-1, M-2)', () => {
  function rig(): SceneDocument {
    const d = createEmptyScene('T', 1);
    addNode(d, { ...createLight('spot', 'Key'), id: 'L', transform: { ...IDENTITY_TRANSFORM, position: { x: 2, y: 2, z: 0 } } });
    addNode(d, { ...createProp('box', 'Box'), id: 'B' });
    d.shots.s1 = { id: 's1', name: 'S1', notes: '', cameraId: null, overrides: {} };
    d.shotOrder.push('s1');
    return d;
  }
  const target = { x: 0, y: 1.6, z: 0 };
  const lightTarget = (n: SceneNode | undefined) => (n && (n.kind === 'light' || n.kind === 'camera') ? n.target : undefined);

  it('I-1: dropped straight above its target after a drag that changed its heading, an aimed light stays aimed with that live heading', () => {
    const d = rig();
    setTarget(d, null, 'L', target);
    // Stored: at (2, 2, 0) facing the target, yaw +90 degrees (west).
    expect(yawOfRotation(node(d, 'L').transform.rotation)).toBeCloseTo(Math.PI / 2, 9);
    // A drag via (0, 2, 1) turned it to yaw 0 (north); straight above the target the live aim keeps that yaw, pitched -89.5 degrees.
    const via = aimRotation({ x: 0, y: 2, z: 1 }, target, 0);
    const above = { x: 0, y: 2, z: 0 };
    const live = aimRotation(above, target, yawOfRotation(via));
    expect(yawOfRotation(live)).toBeCloseTo(0, 9);
    setTransform(d, null, 'L', { ...node(d, 'L').transform, position: above, rotation: live });
    expect(lightTarget(node(d, 'L'))).toEqual(target);
    expect(sameQuat(node(d, 'L').transform.rotation, live)).toBe(true);
    // Dropped onto the target itself (coincident): still aimed.
    const onto = { x: 0, y: 1.6, z: 0 };
    const level = aimRotation(onto, target, yawOfRotation(live));
    setTransform(d, null, 'L', { ...node(d, 'L').transform, position: onto, rotation: level });
    expect(lightTarget(node(d, 'L'))).toEqual(target);
  });

  it('M-1: setTarget keeps a given heading when the target lands straight below the light', () => {
    const d = rig();
    setTarget(d, null, 'L', { x: 2, y: 0, z: 0 }, 0.7);
    expect(yawOfRotation(node(d, 'L').transform.rotation)).toBeCloseTo(0.7, 9);
    // Without one, the stored heading is kept as before.
    const d2 = rig();
    setTarget(d2, null, 'L', { x: 2, y: 0, z: 0 });
    expect(yawOfRotation(node(d2, 'L').transform.rotation)).toBeCloseTo(0, 9);
  });

  it('M-2: a new base target re-aims a shot that overrides the transform but not the target; a shot with its own target is left alone', () => {
    const d = rig();
    setTarget(d, null, 'L', target);
    // Shot s1 moves the light; shot s2 moves it and has a target of its own.
    setTransform(d, 's1', 'L', { ...node(d, 'L').transform, position: { x: -2, y: 3, z: 1 } });
    d.shots.s2 = { id: 's2', name: 'S2', notes: '', cameraId: null, overrides: {} };
    d.shotOrder.push('s2');
    setTransform(d, 's2', 'L', { ...node(d, 'L').transform, position: { x: 1, y: 3, z: 3 } });
    setTarget(d, 's2', 'L', { x: 1, y: 1, z: 0 });
    const s2Before = structuredClone(shot(d, 's2').overrides.L);
    const t2 = { x: 3, y: 1, z: -2 };
    setTarget(d, null, 'L', t2);
    const seen = resolveNode(d, 's1', 'L') as PlacedNode;
    expect(lightTarget(seen)).toEqual(t2);
    const f = forwardOf(seen.transform.rotation);
    const to = { x: 3 - -2, y: 1 - 3, z: -2 - 1 };
    const len = Math.hypot(to.x, to.y, to.z);
    expect(f.x).toBeCloseTo(to.x / len, 9);
    expect(f.y).toBeCloseTo(to.y / len, 9);
    expect(f.z).toBeCloseTo(to.z / len, 9);
    expect(shot(d, 's1').overrides.L!.transform!.position).toEqual({ x: -2, y: 3, z: 1 });
    expect(shot(d, 's2').overrides.L).toEqual(s2Before);
  });

  it('M-2: reparent also clears the node’s target overrides in every shot', () => {
    const d = rig();
    setTarget(d, null, 'L', target);
    setTarget(d, 's1', 'L', { x: 1, y: 1, z: 1 });
    reparent(d, 'L', 'B', node(d, 'L').transform);
    expect(lightTarget(node(d, 'L'))).toBeNull();
    expect(shot(d, 's1').overrides.L?.target).toBeUndefined();
    expect(lightTarget(resolveNode(d, 's1', 'L'))).toBeNull();
  });
});

function sameQuat(a: { x: number; y: number; z: number; w: number }, b: { x: number; y: number; z: number; w: number }): boolean {
  return [a.x - b.x, a.y - b.y, a.z - b.z, a.w - b.w].every((v) => Math.abs(v) < 1e-9);
}

describe('a lamp’s modifier (light modifiers: only a monolight or Fresnel holds one)', () => {
  const box = { ...SOFTBOX_DEFAULTS };
  function lit(type: LightNode['lightType']): SceneDocument {
    const d = scene();
    const l: LightNode = { ...createLight(type, 'L'), id: 'L' };
    d.nodes.L = l;
    d.nodeOrder.push('L');
    return d;
  }
  const reloads = (d: SceneDocument) => expect(parseScene(serializeScene(d)).ok).toBe(true);

  it('refuses a modifier on a panel, a bulb or a sun, base or shot, and writes nothing', () => {
    for (const type of ['panel', 'point', 'sun'] as const) {
      const d = lit(type);
      const before = JSON.stringify(d);
      expect(() => updateNode(d, null, 'L', { modifier: box })).toThrow(/cannot hold a modifier/);
      expect(() => updateNode(d, 's1', 'L', { modifier: box })).toThrow(/cannot hold a modifier/);
      expect(JSON.stringify(d)).toBe(before);
      // Taking one away is always allowed.
      updateNode(d, null, 'L', { modifier: null });
      reloads(d);
    }
  });

  it('refuses a type change and a modifier in one patch that a reload would refuse', () => {
    const d = lit('mono');
    expect(() => updateNode(d, null, 'L', { lightType: 'panel', modifier: box })).toThrow(/cannot hold a modifier/);
    expect((d.nodes.L as LightNode).lightType).toBe('mono');
  });

  it('a boxed lamp turned into a panel drops its box and every shot’s box in the same step', () => {
    const d = lit('mono');
    updateNode(d, null, 'L', { modifier: box });
    updateNode(d, 's1', 'L', { modifier: { ...box, widthCm: 60 }, intensity: 500 });
    updateNode(d, 's1', 'L', { lightType: 'panel' });
    const l = d.nodes.L as LightNode;
    expect(l.lightType).toBe('panel');
    expect(l.modifier).toBeNull();
    expect(shot(d, 's1').overrides.L).toEqual({ intensity: 500 });
    reloads(d);
  });

  it('a type change between lamps that hold one keeps the box', () => {
    const d = lit('mono');
    updateNode(d, null, 'L', { modifier: box });
    updateNode(d, null, 'L', { lightType: 'spot' });
    expect((d.nodes.L as LightNode).modifier).toEqual(box);
  });

  it('removing the base box drops the shots’ overrides of it; a shot’s own removal stays in that shot', () => {
    const d = lit('mono');
    updateNode(d, null, 'L', { modifier: box });
    d.shots.s2 = { id: 's2', name: 'S2', notes: '', cameraId: null, overrides: {} };
    d.shotOrder.push('s2');
    updateNode(d, 's1', 'L', { modifier: { ...box, grid: true } });
    updateNode(d, 's2', 'L', { modifier: { ...box, rollDeg: 90 }, intensity: 700 });
    updateNode(d, null, 'L', { modifier: null });
    expect((d.nodes.L as LightNode).modifier).toBeNull();
    expect(shot(d, 's1').overrides.L).toBeUndefined();
    expect(shot(d, 's2').overrides.L).toEqual({ intensity: 700 });
    reloads(d);
    // In a shot, Remove is that shot's: the base keeps its box.
    const e = lit('mono');
    updateNode(e, null, 'L', { modifier: box });
    updateNode(e, 's1', 'L', { modifier: null });
    expect((e.nodes.L as LightNode).modifier).toEqual(box);
    expect(shot(e, 's1').overrides.L).toEqual({ modifier: null });
  });
});
