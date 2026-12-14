import { describe, it, expect } from 'vitest';
import { createBoard, createCamera, createEmptyScene, createFrame, createLight, createModel, createProp, createWall, DEFAULT_ENVIRONMENT } from './factory';
import { IDENTITY_TRANSFORM, SCENE_VERSION } from './types';
import { parseScene, serializeScene, v10BoxFactor, V4_EXPOSURE_RANGE, type Migrations } from './parse';
import { exposureScale } from '../optics/exposure';
import { sunAnglesOfPosition, sunRotation } from '../light/sunAngles';
import type { CameraNode, LightNode, PropNode, SceneDocument, SceneNode, PlacedNode } from './types';
import { DEFAULT_BOUNDS } from '../scene/bounds';
import type { Gel } from '../light/gels';
import { SOFTBOX_DEFAULTS, softboxOutputFactor, type Softbox } from '../light/modifiers/softbox';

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
    const text = JSON.stringify({ ...d, version: SCENE_VERSION + 1 });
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
    9: (old) => old,
    8: (old) => old,
    7: (old) => old,
    6: (old) => old,
    5: (old) => old,
    4: (old) => old,
    3: (old) => old,
    2: (old) => old,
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
    expect(r.doc.version).toBe(10);
    expect(r.doc.nodes.p).toMatchObject({ surface: 'paint', castShadow: true, receiveShadow: true });
    expect(r.doc.assets).toEqual({});
    // Version 2 gave a scene the default exposure of the time, EV 8; version 4 raises it for the new exposure constant.
    expect(r.doc.environment).toEqual(DEFAULT_ENVIRONMENT); // exactly a new scene's: EV 8 raised by the same shift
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
    ['light width below minimum size', (d) => { light(d).width = 0.01; }],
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
  it('does not run a migration on a current (SCENE_VERSION) document', () => {
    const d = createEmptyScene('T', 1);
    expect(d.version).toBe(SCENE_VERSION);
    // Every step from version 1 up to the current one throws: a current document must go through none of them.
    const boom: Migrations = Object.fromEntries(Array.from({ length: SCENE_VERSION - 1 }, (_, i) => [i + 1, () => { throw new Error('must not run'); }]));
    expect(Object.keys(boom)).toContain(String(SCENE_VERSION - 1));
    expect(parseScene(JSON.stringify(d), boom)).toEqual({ ok: true, doc: d });
  });
  it('the default environment is frozen and documents get their own copy', () => {
    expect(Object.isFrozen(DEFAULT_ENVIRONMENT)).toBe(true);
    expect(Object.isFrozen(DEFAULT_ENVIRONMENT.source)).toBe(true);
    expect(Object.isFrozen(createEmptyScene('T', 1).environment)).toBe(false);
  });
});

describe('migration 2 to 3: a sun shines from where it is placed', () => {
  const at = (x: number, y: number, z: number, rotation = IDENTITY_TRANSFORM.rotation) => ({ position: { x, y, z }, rotation, scale: { x: 1, y: 1, z: 1 } });
  /** A version 2 scene: sun 'sun' at `sunAt` aimed at elevation 45, azimuth 135; a spot, a prop, and a shot overriding the sun's transform. */
  function v2(sunAt: [number, number, number]) {
    const d = lit();
    const sun = { ...createLight('sun', 'Sun'), id: 'sun', transform: at(...sunAt, sunRotation(45, 135)) };
    d.nodes.sun = sun;
    d.nodeOrder.push('sun');
    light(d).transform = at(1, 2, 3, sunRotation(10, 20)); // a spot keeps its aim by rotation
    d.shots.s!.overrides.sun = { transform: at(3, 4, 0, sunRotation(30, 200)), intensity: 5000 };
    d.shots.s!.overrides.l = { transform: at(0, 1, 0, sunRotation(60, 70)) };
    return { ...d, version: 2 } as unknown as SceneDocument;
  }
  const migrate = (d: SceneDocument) => {
    const r = parseScene(JSON.stringify(d));
    if (!r.ok) throw new Error(r.message);
    return r.doc;
  };
  const length = (p: { x: number; y: number; z: number }) => Math.hypot(p.x, p.y, p.z);

  it('moves each sun so its position gives the direction its rotation gave, at its distance from the origin, and its overrides likewise', () => {
    const before = v2([0, 2, 0]);
    const after = migrate(before);
    expect(after.version).toBe(10);
    const sun = (after.nodes.sun as PlacedNode).transform;
    expect(length(sun.position)).toBeCloseTo(2, 9);
    expect(sunAnglesOfPosition(sun.position).elevationDeg).toBeCloseTo(45, 6);
    expect(sunAnglesOfPosition(sun.position).azimuthDeg).toBeCloseTo(135, 6);
    const override = after.shots.s!.overrides.sun!;
    expect(length(override.transform!.position)).toBeCloseTo(5, 9);
    expect(sunAnglesOfPosition(override.transform!.position).elevationDeg).toBeCloseTo(30, 6);
    expect(sunAnglesOfPosition(override.transform!.position).azimuthDeg).toBeCloseTo(200, 6);
    // Everything else is unchanged: the rotations, scales, other nodes, other overrides and the rest of the sun.
    const expected = structuredClone(before) as SceneDocument;
    expected.version = 10; // through migrations 3 to 4 to 10 as well: exposure raised, no active camera
    expected.bounce = false; // migration 8 to 9: an existing scene keeps the look it had
    expected.environment.exposureEv = before.environment.exposureEv + Math.log2(1.2 / 0.694);
    expected.activeCameraId = null;
    (expected.nodes.sun as PlacedNode).transform.position = sun.position;
    expected.shots.s!.overrides.sun!.transform!.position = override.transform!.position;
    expect(after).toEqual(expected);
    expect(parseScene(serializeScene(after))).toEqual({ ok: true, doc: after });
  });

  it('puts a sun closer than 1 m to the origin 5 m away, in the direction its rotation gave', () => {
    for (const p of [[0, 0, 0], [0, 0.5, 0], [0.3, 0.4, 0.2]] as [number, number, number][]) {
      const sun = (migrate(v2(p)).nodes.sun as PlacedNode).transform.position;
      expect(length(sun)).toBeCloseTo(5, 9);
      expect(sunAnglesOfPosition(sun).elevationDeg).toBeCloseTo(45, 6);
      expect(sunAnglesOfPosition(sun).azimuthDeg).toBeCloseTo(135, 6);
    }
  });

  it('keeps a sun that was rotated straight down above the origin', () => {
    const d = v2([2, 2, 1]); // 3 m from the origin
    (d.nodes.sun as PlacedNode).transform.rotation = sunRotation(90, 0);
    const sun = (migrate(d).nodes.sun as PlacedNode).transform.position;
    expect(sun.x).toBeCloseTo(0, 9);
    expect(sun.y).toBeCloseTo(3, 9);
    expect(sun.z).toBeCloseTo(0, 9);
  });

  it('opens a version 1 scene through both migrations', () => {
    const v1 = { version: 1, metadata: { title: 'T', author: '', created: 1, modified: 1 },
      nodes: { p: { id: 'p', kind: 'prop', name: 'Box', parentId: null, transform: at(1, 0.5, 0), visible: true, shape: 'box', color: '#b8b8b8' } },
      nodeOrder: ['p'], shots: { s: { id: 's', name: 'S', notes: '', cameraId: null, overrides: { p: { transform: at(2, 0.5, 0) } } } }, shotOrder: ['s'] };
    const r = parseScene(JSON.stringify(v1));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.doc.version).toBe(10);
    expect((r.doc.nodes.p as PlacedNode).transform).toEqual(at(1, 0.5, 0));
    expect(r.doc.shots.s!.overrides.p).toEqual({ transform: at(2, 0.5, 0) });
  });

  it('leaves a malformed sun for validation to reject, rather than failing in the migration', () => {
    const d = v2([0, 2, 0]) as unknown as { nodes: Record<string, { transform: unknown }> };
    d.nodes.sun!.transform = 'nope';
    expect(parseScene(JSON.stringify(d))).toMatchObject({ ok: false, reason: 'invalid' });
    expect(parseScene(JSON.stringify(d)).ok === false && (parseScene(JSON.stringify(d)) as { message: string }).message).not.toMatch(/Migration/);
  });
});

const SHIFT = Math.log2(1.2 / 0.694);

/** The lit() scene with camera 'c' (made active) and camera 'c2'. */
function withCameras() {
  const d = lit();
  for (const c of [{ ...createCamera('A cam'), id: 'c' }, { ...createCamera('B cam'), id: 'c2' }]) {
    d.nodes[c.id] = c;
    d.nodeOrder.push(c.id);
  }
  d.activeCameraId = 'c';
  return d;
}
const camera = (d: SceneDocument, id = 'c') => d.nodes[id] as CameraNode;

describe('version 4: cameras', () => {
  it('round-trips a scene with cameras, an active camera and a shot overriding camera keys', () => {
    const d = withCameras();
    Object.assign(camera(d), { sensorPreset: 'custom', sensorWidth: 30, sensorHeight: 20, focalLength: 85, fNumber: 1.4, focusDistance: 2.5, iso: 1600, shutterAngle: 172.8, frameRate: 25, ndStops: 0.6, frameGuide: '2.39:1' });
    d.shots.s!.overrides.c = { focalLength: 50, fNumber: 4, focusDistance: 10, iso: 400, shutterAngle: 90, ndStops: 3, frameGuide: '4:3', visible: false };
    const r = parseScene(serializeScene(d));
    expect(r).toEqual({ ok: true, doc: d });
    expect(r.ok && r.doc.activeCameraId).toBe('c');
  });
  it('accepts no active camera, with or without cameras', () => {
    const d = withCameras();
    d.activeCameraId = null;
    expect(parseScene(serializeScene(d))).toEqual({ ok: true, doc: d });
    expect(parseScene(serializeScene(lit()))).toMatchObject({ ok: true, doc: { activeCameraId: null } });
  });
  it.each<[keyof CameraNode, number, number]>([
    ['sensorWidth', 3.99, 70.01],
    ['sensorHeight', 3.99, 70.01],
    ['focalLength', 7.99, 400.01],
    ['fNumber', 0.94, 32.01],
    ['focusDistance', 0.099, 1000.01],
    ['iso', 49, 25601],
    ['shutterAngle', 0.99, 360.01],
    ['frameRate', 0.99, 120.01],
    ['ndStops', -0.01, 10.01],
  ])('rejects %s out of range, below (%s) and above (%s), and accepts both ends', (key, below, above) => {
    for (const bad of [below, above, NaN, Infinity]) {
      const d = withCameras();
      (camera(d) as Record<string, unknown>)[key] = bad;
      expect(parseScene(JSON.stringify(d)), `${key} = ${bad}`).toMatchObject({ ok: false, reason: 'invalid' });
    }
    const ends: Record<string, [number, number]> = {
      sensorWidth: [4, 70], sensorHeight: [4, 70], focalLength: [8, 400], fNumber: [0.95, 32], focusDistance: [0.1, 1000],
      iso: [50, 25600], shutterAngle: [1, 360], frameRate: [1, 120], ndStops: [0, 10],
    };
    for (const ok of ends[key]!) {
      const d = withCameras();
      (camera(d) as Record<string, unknown>)[key] = ok;
      expect(parseScene(JSON.stringify(d)), `${key} = ${ok}`).toMatchObject({ ok: true });
    }
  });
  it.each<[string, (d: SceneDocument) => void]>([
    ['an unknown sensor preset', (d) => { (camera(d) as { sensorPreset: string }).sensorPreset = 'imax'; }],
    ['an unknown frame guide', (d) => { (camera(d) as { frameGuide: string }).frameGuide = '1:1'; }],
    ['a camera key overridden on a light', (d) => { d.shots.s!.overrides.l = { focalLength: 50 }; }],
    ['a camera key overridden on a prop', (d) => { d.shots.s!.overrides.p = { frameGuide: '4:3' }; }],
    ['a camera key overridden on a model', (d) => { d.shots.s!.overrides.m = { iso: 400 }; }],
    ['a light key overridden on a camera', (d) => { d.shots.s!.overrides.c = { intensity: 5 }; }],
    ['a shadow key overridden on a camera, which has none', (d) => { d.shots.s!.overrides.c = { castShadow: false }; }],
    ['a camera override out of range', (d) => { d.shots.s!.overrides.c = { fNumber: 0.5 }; }],
    ['an active camera that does not exist', (d) => { d.activeCameraId = 'ghost'; }],
    ['an active camera that is not a camera', (d) => { d.activeCameraId = 'l'; }],
    ['an inherited name as the active camera', (d) => { d.activeCameraId = 'constructor'; }],
    ['a missing activeCameraId', (d) => { delete (d as Partial<SceneDocument>).activeCameraId; }],
  ])('rejects %s', (_n, corrupt) => {
    const d = withCameras();
    corrupt(d);
    expect(parseScene(JSON.stringify(d))).toMatchObject({ ok: false, reason: 'invalid' });
  });
  it('the sensor-size keys and the frame rate are not overridable per shot', () => {
    const d = withCameras();
    d.shots.s!.overrides.c = { sensorWidth: 30 } as never;
    const r = parseScene(JSON.stringify(d));
    // Unknown override keys are dropped by the schema, as before: nothing of the kind reaches the document.
    expect(r.ok && r.doc.shots.s!.overrides.c).toEqual({});
  });
});

describe('migration 3 to 4: cameras and the exposure constant', () => {
  /** A version 3 scene as M1 saved it: a light, a prop, a model, a shot with overrides, an HDRI environment at `ev`. */
  function v3(ev: number) {
    const d = lit();
    d.assets[HASH_B] = { id: HASH_B, kind: 'hdri', name: 'sky.hdr', ext: 'hdr', bytes: 9 };
    d.environment = { source: { kind: 'asset', assetId: HASH_B }, illuminanceLux: 20000, rotationDeg: 30, showBackground: false, exposureEv: ev };
    d.shots.s!.overrides.l = { intensity: 7, visible: false };
    const { activeCameraId, ...rest } = d;
    void activeCameraId;
    return { ...rest, version: 3 };
  }

  it('raises the exposure by log2(1.2 / 0.694), 0.7900 to 4 decimals, adds no active camera, and changes nothing else', () => {
    expect(SHIFT.toFixed(4)).toBe('0.7900');
    const before = v3(11.25);
    const r = parseScene(JSON.stringify(before));
    if (!r.ok) throw new Error(r.message);
    expect(r.doc.version).toBe(10);
    expect(r.doc.activeCameraId).toBeNull();
    expect((r.doc.environment.exposureEv - 11.25).toFixed(4)).toBe('0.7900');
    expect(r.doc.environment.exposureEv).toBe(11.25 + SHIFT);
    const { version, activeCameraId, environment, ...rest } = r.doc;
    void version; void activeCameraId;
    const { version: v, environment: e, ...restBefore } = before;
    void v;
    expect(rest).toEqual({ ...restBefore, bounce: false }); // migration 8 to 9: an existing scene keeps the look it had
    expect({ ...environment, exposureEv: 11.25 }).toEqual(e);
  });

  it('the image scale is the same after the migration: 1 / (0.694 * 2^(EV + shift)) equals 1 / (1.2 * 2^EV)', () => {
    for (const ev of [-5.9, 0, 8, 14.5, 20]) {
      const r = parseScene(JSON.stringify(v3(ev)));
      if (!r.ok) throw new Error(r.message);
      expect(1 / (0.694 * 2 ** r.doc.environment.exposureEv)).toBeCloseTo(1 / (1.2 * 2 ** ev), 12);
    }
  });

  it('keeps every M1 exposure in the field range, unclamped: 20 becomes 20.79 and -6 becomes -5.21', () => {
    const top = parseScene(JSON.stringify(v3(20)));
    expect(top.ok && top.doc.environment.exposureEv).toBe(20 + SHIFT);
    const bottom = parseScene(JSON.stringify(v3(-6)));
    expect(bottom.ok && bottom.doc.environment.exposureEv).toBe(-6 + SHIFT);
  });
  it('clamps with bounds of its own, frozen for version 4 (-6 and 24), not the live field range: a later range change cannot change what it gives', () => {
    expect(V4_EXPOSURE_RANGE).toEqual({ min: -6, max: 24 });
    // Out of M1's range (only a damaged file has these), clamped to the frozen limits as written.
    const high = parseScene(JSON.stringify(v3(30)));
    expect(high.ok && high.doc.environment.exposureEv).toBe(24);
    const low = parseScene(JSON.stringify(v3(-20)));
    expect(low.ok && low.doc.environment.exposureEv).toBe(-6);
  });
  it.each([-6.01, 24.01])('rejects an exposure of %s, outside -6 to 24', (ev) => {
    const d = lit();
    d.environment.exposureEv = ev;
    expect(parseScene(JSON.stringify(d))).toMatchObject({ ok: false, reason: 'invalid' });
  });
  it.each([-6, 24, -5.2, 20.8])('accepts a version 4 exposure of %s: the range is -6 to 24, and the earlier limits -5.2 and 20.8 stay valid', (ev) => {
    const d = lit();
    d.environment.exposureEv = ev;
    const r = parseScene(serializeScene(d));
    expect(r).toEqual({ ok: true, doc: d });
    expect(r.ok && r.doc.version).toBe(10);
  });

  it('the editor view looks the same after the migration: exposureScale(migrated EV) times a surface luminance is the M1 product', () => {
    // M1 (src/core/light/exposure.ts at 9bccfe9): exposureFromEv(ev) = 1 / (1.2 * 2^ev), ev clamped to -6..20.
    const m1Scale = (ev: number) => 1 / (1.2 * 2 ** Math.min(20, Math.max(-6, ev)));
    for (const ev of [-6, -5.9, 0, 8, 11.25, 14.5, 20])
      for (const nits of [0.01, 18, 5730]) {
        const r = parseScene(JSON.stringify(v3(ev)));
        if (!r.ok) throw new Error(r.message);
        const product = exposureScale(r.doc.environment.exposureEv) * nits;
        expect(product / (m1Scale(ev) * nits), `EV ${ev}, ${nits} nits`).toBeCloseTo(1, 12);
      }
  });

  it('a scene saved in M1 opens with no camera and saves as version 10 without losing anything', () => {
    const r = parseScene(JSON.stringify(v3(9)));
    if (!r.ok) throw new Error(r.message);
    expect(Object.values(r.doc.nodes).some((n) => n.kind === 'camera')).toBe(false);
    const text = serializeScene(r.doc);
    expect(JSON.parse(text).version).toBe(10);
    expect(parseScene(text)).toEqual({ ok: true, doc: r.doc });
  });

  it('leaves a malformed environment for validation to reject', () => {
    const d = { ...v3(9), environment: { exposureEv: 'bright' } };
    const r = parseScene(JSON.stringify(d));
    expect(r).toMatchObject({ ok: false, reason: 'invalid' });
    expect((r as { message: string }).message).not.toMatch(/Migration/);
  });

  it('opens a version 1 scene through every step: the exposure version 2 gave it, raised; no camera; everything else as before', () => {
    const t = { position: { x: 1, y: 0.5, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 }, scale: { x: 1, y: 1, z: 1 } };
    const v1 = { version: 1, metadata: { title: 'T', author: '', created: 1, modified: 1 },
      nodes: { p: { id: 'p', kind: 'prop', name: 'Box', parentId: null, transform: t, visible: true, shape: 'box', color: '#b8b8b8' } },
      nodeOrder: ['p'], shots: { s: { id: 's', name: 'S', notes: '', cameraId: null, overrides: { p: { visible: false } } } }, shotOrder: ['s'] };
    const r = parseScene(JSON.stringify(v1));
    if (!r.ok) throw new Error(r.message);
    expect(r.doc).toEqual({
      ...v1,
      version: 10,
      nodes: { p: { ...v1.nodes.p, surface: 'paint', castShadow: true, receiveShadow: true } },
      assets: {},
      environment: { source: { kind: 'none' }, illuminanceLux: 0, rotationDeg: 0, showBackground: true, exposureEv: 8 + SHIFT },
      activeCameraId: null,
      bounds: DEFAULT_BOUNDS,
      bounce: false,
    });
  });
});

describe('migration 4 to 5: gels', () => {
  /** A version 4 scene as M2 saved it: lit() with a sun and camera, a shot overriding the spot, and no gel field on any light. */
  function v4() {
    const d = withCameras();
    const sun = { ...createLight('sun', 'Sun'), id: 'sun' };
    d.nodes.sun = sun;
    d.nodeOrder.push('sun');
    d.shots.s!.overrides.l = { intensity: 7, colorKelvin: 3200 };
    // Neither gels (version 5) nor targets (version 6) existed then.
    const nodes = Object.fromEntries(
      Object.entries(d.nodes).map(([k, n]) => {
        if (n.kind === 'camera') {
          const { target, ...rest } = n;
          void target;
          return [k, rest];
        }
        if (n.kind !== 'light') return [k, n];
        const { gel, target, ...rest } = n;
        void gel;
        void target;
        return [k, rest];
      }),
    );
    return { ...d, nodes, version: 4 };
  }

  it('adds no gel to every light and changes nothing else (and, through migration 5 to 6, no target)', () => {
    const before = v4();
    expect(Object.values(before.nodes).some((n) => 'gel' in (n as object))).toBe(false);
    const r = parseScene(JSON.stringify(before));
    if (!r.ok) throw new Error(r.message);
    expect(r.doc.version).toBe(10);
    const expected = structuredClone(before) as unknown as SceneDocument;
    expected.version = 10;
    expected.bounce = false;
    for (const id of ['l', 'sun']) (expected.nodes[id] as LightNode).gel = { kind: 'none' };
    for (const id of ['l', 'sun', 'c', 'c2']) (expected.nodes[id] as LightNode | CameraNode).target = null;
    expect(r.doc).toEqual(expected);
    expect(r.doc.nodes.p).toEqual(before.nodes.p);
    expect(parseScene(serializeScene(r.doc))).toEqual({ ok: true, doc: r.doc });
  });

  it('opens a version 1 scene with a light through every step, with no gel', () => {
    const v1 = { version: 1, metadata: { title: 'T', author: '', created: 1, modified: 1 },
      nodes: { l: { ...v4().nodes.l, id: 'l' } }, nodeOrder: ['l'], shots: {}, shotOrder: [] };
    const r = parseScene(JSON.stringify(v1));
    if (!r.ok) throw new Error(r.message);
    expect(r.doc.version).toBe(10);
    expect((r.doc.nodes.l as LightNode).gel).toEqual({ kind: 'none' });
    expect((r.doc.nodes.l as LightNode).target).toBeNull();
  });

  it.each<[string, Gel]>([
    ['none', { kind: 'none' }],
    ['a named gel', { kind: 'named', id: 'ctb-full' }],
    ['a custom colour', { kind: 'custom', color: '#12aBcD' }],
  ])('round-trips a version 5 light with %s, on the node and in a shot override', (_n, gel) => {
    const d = lit();
    light(d).gel = gel;
    d.shots.s!.overrides.l = { gel };
    expect(parseScene(serializeScene(d))).toEqual({ ok: true, doc: d });
  });

  it.each<[string, unknown]>([
    ['an unknown named gel', { kind: 'named', id: 'cto-double' }],
    ['a malformed custom colour', { kind: 'custom', color: 'blue' }],
    ['a short custom colour', { kind: 'custom', color: '#fff' }],
    ['an unknown gel kind', { kind: 'frost' }],
    ['no gel at all', undefined],
  ])('rejects %s as invalid', (_n, gel) => {
    const d = lit() as unknown as { nodes: Record<string, Record<string, unknown>> };
    d.nodes.l!.gel = gel;
    expect(parseScene(JSON.stringify(d))).toMatchObject({ ok: false, reason: 'invalid' });
    const o = lit() as unknown as { shots: Record<string, { overrides: Record<string, unknown> }> };
    if (gel !== undefined) {
      o.shots.s!.overrides.l = { gel };
      expect(parseScene(JSON.stringify(o))).toMatchObject({ ok: false, reason: 'invalid' });
    }
  });

  it('rejects a gel overridden on a prop or a camera', () => {
    const d = withCameras();
    d.shots.s!.overrides.p = { gel: { kind: 'none' } } as never;
    expect(parseScene(JSON.stringify(d))).toMatchObject({ ok: false, reason: 'invalid' });
    const c = withCameras();
    c.shots.s!.overrides.c = { gel: { kind: 'none' } } as never;
    expect(parseScene(JSON.stringify(c))).toMatchObject({ ok: false, reason: 'invalid' });
  });
});

describe('migration 5 to 6: targets', () => {
  /** A version 5 scene as the gels build saved it: lights (a spot, a sun) and cameras with no target, shots overriding a light and a camera. */
  function v5() {
    const d = withCameras();
    d.nodes.sun = { ...createLight('sun', 'Sun'), id: 'sun' };
    d.nodeOrder.push('sun');
    light(d).gel = { kind: 'named', id: 'cto-half' };
    d.shots.s!.overrides.l = { intensity: 7, transform: { ...IDENTITY_TRANSFORM, position: { x: 1, y: 2, z: 3 } } };
    d.shots.s!.overrides.c = { focusDistance: 4 };
    const nodes = Object.fromEntries(
      Object.entries(d.nodes).map(([k, n]) => {
        if (n.kind !== 'light' && n.kind !== 'camera') return [k, n];
        const { target, ...rest } = n;
        void target;
        return [k, rest];
      }),
    );
    return { ...d, nodes, version: 5 };
  }

  it('gives every light and camera no target and changes nothing else', () => {
    const before = v5();
    expect(Object.values(before.nodes).some((n) => 'target' in (n as object))).toBe(false);
    const r = parseScene(JSON.stringify(before));
    if (!r.ok) throw new Error(r.message);
    expect(r.doc.version).toBe(10);
    const expected = structuredClone(before) as unknown as SceneDocument;
    expected.version = 10;
    expected.bounce = false;
    for (const id of ['l', 'sun', 'c', 'c2']) (expected.nodes[id] as LightNode | CameraNode).target = null;
    expect(r.doc).toEqual(expected);
    // Props, models and the shots' overrides are untouched.
    expect(r.doc.nodes.p).toEqual(before.nodes.p);
    expect(r.doc.nodes.m).toEqual(before.nodes.m);
    expect(r.doc.shots).toEqual(before.shots);
    expect(parseScene(serializeScene(r.doc))).toEqual({ ok: true, doc: r.doc });
  });

  it('opens a version 4 scene through both migrations: no gel, no target, otherwise deep-equal', () => {
    const v5doc = v5();
    const nodes = Object.fromEntries(
      Object.entries(v5doc.nodes).map(([k, n]) => {
        if ((n as { kind: string }).kind !== 'light') return [k, n];
        const { gel, ...rest } = n as LightNode;
        void gel;
        return [k, rest];
      }),
    );
    const v4doc = { ...v5doc, nodes, version: 4 };
    const r = parseScene(JSON.stringify(v4doc));
    if (!r.ok) throw new Error(r.message);
    const expected = structuredClone(v4doc) as unknown as SceneDocument;
    expected.version = 10;
    expected.bounce = false;
    for (const id of ['l', 'sun']) (expected.nodes[id] as LightNode).gel = { kind: 'none' };
    for (const id of ['l', 'sun', 'c', 'c2']) (expected.nodes[id] as LightNode | CameraNode).target = null;
    expect(r.doc).toEqual(expected);
  });

  it('round-trips a version 6 target on a light and a camera, and a target (or none) overridden in a shot', () => {
    const d = withCameras();
    light(d).target = { x: 1, y: 1.6, z: -2 };
    camera(d).target = { x: 0, y: 1.2, z: 0 };
    d.shots.s!.overrides.l = { target: null };
    d.shots.s!.overrides.c = { target: { x: 3, y: 1, z: 3 } };
    expect(parseScene(serializeScene(d))).toEqual({ ok: true, doc: d });
  });

  it.each<[string, unknown]>([
    ['a target missing a coordinate', { x: 1, y: 2 }],
    ['a target that is not a point', 'box'],
    ['no target field at all', undefined],
  ])('rejects %s as invalid', (_n, target) => {
    const d = withCameras() as unknown as { nodes: Record<string, Record<string, unknown>> };
    d.nodes.l!.target = target;
    expect(parseScene(JSON.stringify(d))).toMatchObject({ ok: false, reason: 'invalid' });
    const c = withCameras() as unknown as { nodes: Record<string, Record<string, unknown>> };
    c.nodes.c!.target = target;
    expect(parseScene(JSON.stringify(c))).toMatchObject({ ok: false, reason: 'invalid' });
  });

  it('rejects a target overridden for a prop', () => {
    const o = withCameras();
    o.shots.s!.overrides.p = { target: null } as never;
    expect(parseScene(JSON.stringify(o))).toMatchObject({ ok: false, reason: 'invalid' });
  });
});

describe('migration 6 to 7: walls', () => {
  /** A version 6 scene as the targets build saved it: lights, cameras, a target, shots overriding a light and a camera; no walls. */
  function v6() {
    const d = withCameras();
    light(d).target = { x: 1, y: 1.6, z: -2 };
    light(d).gel = { kind: 'named', id: 'cto-half' };
    d.shots.s!.overrides.l = { intensity: 7, target: null };
    d.shots.s!.overrides.c = { focusDistance: 4 };
    return { ...structuredClone(d), version: 6 };
  }

  it('changes nothing but the version', () => {
    const before = v6();
    const r = parseScene(JSON.stringify(before));
    if (!r.ok) throw new Error(r.message);
    expect(r.doc).toEqual({ ...before, version: 10, bounce: false });
  });

  it('a version 4 scene still opens through every migration', () => {
    const d = v6() as unknown as { nodes: Record<string, Record<string, unknown>>; version: number };
    for (const n of Object.values(d.nodes)) {
      if (n.kind === 'light') delete n.gel;
      if (n.kind === 'light' || n.kind === 'camera') delete n.target;
    }
    const r = parseScene(JSON.stringify({ ...d, version: 4 }));
    if (!r.ok) throw new Error(r.message);
    expect(r.doc.version).toBe(10);
    expect(light(r.doc).gel).toEqual({ kind: 'none' });
    expect(light(r.doc).target).toBeNull();
  });

  /** withCameras() with an L of two walls. */
  function walled() {
    const d = withCameras();
    for (const w of [
      { ...createWall({ x: 0, z: 0 }, { x: 4, z: 0 }, 'Wall 1')!, id: 'w1' },
      { ...createWall({ x: 4, z: 0 }, { x: 4, z: 3 }, 'Wall 2')!, id: 'w2', height: 3, thickness: 0.25, color: '#ffffff' },
    ]) {
      d.nodes[w.id] = w;
      d.nodeOrder.push(w.id);
    }
    return d;
  }

  it('round-trips a scene with walls', () => {
    const d = walled();
    expect(parseScene(serializeScene(d))).toEqual({ ok: true, doc: d });
  });

  it.each<[string, (w: Record<string, unknown>) => void]>([
    ['height 0', (w) => void (w.height = 0)],
    ['height over 10 m', (w) => void (w.height = 10.5)],
    ['thickness under 2 cm', (w) => void (w.thickness = 0.01)],
    ['a missing end', (w) => void delete w.end],
    ['an end with no z', (w) => void (w.end = { x: 1 })],
    ['a parent', (w) => void (w.parentId = 'p')],
    ['no length', (w) => void (w.end = { x: 0, z: 0 })],
    ['a colour that is not #rrggbb', (w) => void (w.color = 'grey')],
  ])('rejects a wall with %s as invalid', (_n, spoil) => {
    const d = walled() as unknown as { nodes: Record<string, Record<string, unknown>> };
    spoil(d.nodes.w1!);
    expect(parseScene(JSON.stringify(d))).toMatchObject({ ok: false, reason: 'invalid' });
  });

  it('rejects a node under a wall, and any shot override of a wall', () => {
    const under = walled();
    (under.nodes.p as PropNode).parentId = 'w1';
    expect(parseScene(JSON.stringify(under))).toMatchObject({ ok: false, reason: 'invalid' });
    const overridden = walled();
    overridden.shots.s!.overrides.w1 = { visible: false };
    expect(parseScene(JSON.stringify(overridden))).toMatchObject({ ok: false, reason: 'invalid' });
  });
});

describe('migration 7 to 8: bounds', () => {
  /** A version 7 scene as the walls build saved it: no bounds. */
  function v7(d: SceneDocument = createEmptyScene('T', 1)) {
    const { bounds, ...rest } = structuredClone(d);
    void bounds;
    return { ...rest, version: 7 };
  }
  const boxAt = (x: number, id = 'b') => {
    const p = { ...createProp('box', 'Box'), id };
    p.transform.position = { x, y: 0.5, z: 0 };
    return p;
  };
  const sceneOf = (...nodes: SceneNode[]) => {
    const d = createEmptyScene('T', 1);
    for (const n of nodes) {
      d.nodes[n.id] = n;
      d.nodeOrder.push(n.id);
    }
    return d;
  };

  it('gives an empty scene the default bounds', () => {
    const r = parseScene(JSON.stringify(v7()));
    if (!r.ok) throw new Error(r.message);
    expect(r.doc.bounds).toEqual(DEFAULT_BOUNDS);
  });

  it('fits the bounds to the content: a box at x = 14 gives a 30 m width (15 m each side: 14 m and the 1 m margin)', () => {
    const r = parseScene(JSON.stringify(v7(sceneOf(boxAt(14)))));
    if (!r.ok) throw new Error(r.message);
    expect(r.doc.bounds).toEqual({ width: 30, depth: 20, height: 8 });
  });

  it('is not enlarged by a sun far away', () => {
    const sun = { ...createLight('sun', 'Sun'), id: 'sun' };
    sun.transform.position = { x: 300, y: 200, z: -400 };
    const r = parseScene(JSON.stringify(v7(sceneOf(boxAt(1), sun))));
    if (!r.ok) throw new Error(r.message);
    expect(r.doc.bounds).toEqual(DEFAULT_BOUNDS);
  });

  it('changes nothing else', () => {
    const before = v7(withCameras());
    const r = parseScene(JSON.stringify(before));
    if (!r.ok) throw new Error(r.message);
    expect(r.doc).toEqual({ ...before, version: 10, bounds: DEFAULT_BOUNDS, bounce: false });
  });

  it('a version 4 scene still opens through every migration, its bounds fitted to it', () => {
    const d = v7(sceneOf(boxAt(14))) as unknown as { nodes: Record<string, Record<string, unknown>>; version: number };
    const r = parseScene(JSON.stringify({ ...d, version: 4 }));
    if (!r.ok) throw new Error(r.message);
    expect(r.doc.version).toBe(10);
    expect(r.doc.bounds).toEqual({ width: 30, depth: 20, height: 8 });
  });

  it.each<[string, unknown]>([
    ['no bounds', undefined],
    ['a width under 2 m', { width: 1.9, depth: 20, height: 8 }],
    ['a depth over 200 m', { width: 20, depth: 201, height: 8 }],
    ['a height over 50 m', { width: 20, depth: 20, height: 51 }],
    ['a missing height', { width: 20, depth: 20 }],
  ])('rejects a version 8 scene with %s as invalid', (_n, bounds) => {
    const d = { ...createEmptyScene('T', 1), bounds };
    expect(parseScene(JSON.stringify(d))).toMatchObject({ ok: false, reason: 'invalid' });
  });

  it('round-trips the bounds', () => {
    const d = createEmptyScene('T', 1, { width: 6, depth: 7.5, height: 3 });
    expect(parseScene(serializeScene(d))).toEqual({ ok: true, doc: d });
  });
});

describe('migration 8 to 9: bounce light and bounce boards', () => {
  /** A version 8 scene as the bounds build saved it: no `bounce`. */
  function v8(d: SceneDocument = createEmptyScene('T', 1)) {
    const { bounce, ...rest } = structuredClone(d);
    void bounce;
    return { ...rest, version: 8 };
  }

  it('sets bounce off (an existing scene looks as it did) and changes nothing else', () => {
    const before = v8(withCameras());
    const r = parseScene(JSON.stringify(before));
    if (!r.ok) throw new Error(r.message);
    expect(r.doc).toEqual({ ...before, version: 10, bounce: false });
  });

  it('a version 4 scene still opens through every migration, with bounce off', () => {
    const d = v8(withCameras()) as unknown as Record<string, unknown>;
    const { bounds, ...v7 } = d;
    void bounds;
    const nodes = Object.fromEntries(
      Object.entries(v7.nodes as Record<string, Record<string, unknown>>).map(([k, n]) => {
        const { gel, target, ...rest } = n;
        void gel;
        void target;
        return [k, rest];
      }),
    );
    const r = parseScene(JSON.stringify({ ...v7, nodes, version: 4 }));
    if (!r.ok) throw new Error(r.message);
    expect(r.doc.version).toBe(10);
    expect(r.doc.bounce).toBe(false);
    expect(r.doc.bounds).toEqual(DEFAULT_BOUNDS);
  });

  it('round-trips a scene with bounce off and a board, aimed or free, and a board’s target and position overridden in a shot', () => {
    const d = createEmptyScene('T', 1);
    d.bounce = false;
    const board = { ...createBoard('Bounce board 1'), id: 'b', target: { x: 0, y: 1, z: 0 } };
    const flag = { ...createBoard('Flag 1'), id: 'f', surface: 'black' as const, size: '12x12' as const };
    for (const n of [board, flag]) {
      d.nodes[n.id] = n;
      d.nodeOrder.push(n.id);
    }
    d.shots.s = { id: 's', name: 'S', notes: '', cameraId: null, overrides: { b: { target: null, visible: false }, f: { transform: { ...flag.transform, position: { x: 1, y: 2, z: 3 } } } } };
    d.shotOrder = ['s'];
    expect(parseScene(serializeScene(d))).toEqual({ ok: true, doc: d });
  });

  it.each<[string, Record<string, unknown>]>([
    ['an unknown size', { size: '6x6' }],
    ['an unknown surface', { surface: 'mirror' }],
    ['no target field', { target: undefined }],
    ['no surface', { surface: undefined }],
  ])('rejects a board with %s', (_n, patch) => {
    const d = createEmptyScene('T', 1);
    const board = { ...createBoard('Bounce board 1'), id: 'b', ...patch };
    d.nodes.b = board as SceneNode;
    d.nodeOrder.push('b');
    expect(parseScene(JSON.stringify(d))).toMatchObject({ ok: false, reason: 'invalid' });
  });

  it('rejects a version 9 scene without bounce, and a light-only field overridden on a board', () => {
    const { bounce, ...rest } = createEmptyScene('T', 1);
    void bounce;
    expect(parseScene(JSON.stringify(rest))).toMatchObject({ ok: false, reason: 'invalid' });
    const d = createEmptyScene('T', 1);
    d.nodes.b = { ...createBoard('Bounce board 1'), id: 'b' };
    d.nodeOrder.push('b');
    d.shots.s = { id: 's', name: 'S', notes: '', cameraId: null, overrides: { b: { intensity: 5 } } };
    d.shotOrder = ['s'];
    expect(parseScene(JSON.stringify(d))).toMatchObject({ ok: false, reason: 'invalid' });
  });
});

describe('version 9: diffusion frames (M3 Task 5c-2)', () => {
  it('round-trips a frame, aimed or free, with its target overridden in a shot', () => {
    const d = createEmptyScene('T', 1);
    const aimed = { ...createFrame('Diffusion frame 1'), id: 'f', target: { x: 0, y: 1, z: 0 } };
    const free = { ...createFrame('Diffusion frame 2'), id: 'g', size: '12x12' as const, material: 'quarter' as const };
    for (const n of [aimed, free]) {
      d.nodes[n.id] = n;
      d.nodeOrder.push(n.id);
    }
    d.shots.s = { id: 's', name: 'S', notes: '', cameraId: null, overrides: { f: { target: null } } };
    d.shotOrder = ['s'];
    expect(parseScene(serializeScene(d))).toEqual({ ok: true, doc: d });
  });

  it.each<[string, Record<string, unknown>]>([
    ['an unknown size', { size: '6x6' }],
    ['an unknown material', { material: 'silk' }],
    ['no target field', { target: undefined }],
  ])('rejects a frame with %s', (_n, patch) => {
    const d = createEmptyScene('T', 1);
    d.nodes.f = { ...createFrame('Diffusion frame 1'), id: 'f', ...patch } as SceneNode;
    d.nodeOrder.push('f');
    expect(parseScene(JSON.stringify(d))).toMatchObject({ ok: false, reason: 'invalid' });
  });
});

describe('migration 9 to 10: panels, monolights and a soft box fitted to a lamp', () => {
  /** A version 9 scene with one light (no `modifier`; `softbox` was then a light type), and shot 'shot' overriding it with `override`. */
  function sceneV9With(patch: Record<string, unknown>, override?: Record<string, unknown>) {
    const d = createEmptyScene('T', 1) as unknown as Record<string, unknown> & { nodes: Record<string, unknown>; nodeOrder: string[]; shots: Record<string, unknown>; shotOrder: string[] };
    const { modifier, ...v9Light } = { ...createLight('spot', 'Light'), ...patch } as LightNode & Record<string, unknown>;
    void modifier;
    const id = v9Light.id;
    d.nodes[id] = v9Light;
    d.nodeOrder.push(id);
    if (override) {
      d.shots.shot = { id: 'shot', name: 'Shot', notes: '', cameraId: null, overrides: { [id]: override } };
      d.shotOrder.push('shot');
    }
    return { ...d, version: 9 };
  }
  const opened = (v9: unknown) => {
    const r = parseScene(JSON.stringify(v9));
    if (!r.ok) throw new Error(r.message);
    return r.doc;
  };

  it('9 -> 10: a 0.9 x 1.2 soft box becomes a monolight with a hidden-body box of that size, same light out', () => {
    const v9 = sceneV9With({ id: 'S', lightType: 'softbox', width: 0.9, height: 1.2, intensity: 15000, castShadow: false });
    const r = parseScene(JSON.stringify(v9));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.doc.version).toBe(10);
    const n = r.doc.nodes.S as LightNode;
    expect(n).toMatchObject({ lightType: 'mono', castShadow: false, modifier: { kind: 'softbox', widthCm: 90, heightCm: 120, showBody: false } });
    expect(n.intensity * softboxOutputFactor(n.modifier!)).toBeCloseTo(15000, 6);
    // The rest of the box is the default soft box.
    expect(n.modifier).toEqual({ ...SOFTBOX_DEFAULTS, widthCm: 90, heightCm: 120, showBody: false });
    expect(parseScene(serializeScene(r.doc))).toEqual({ ok: true, doc: r.doc });
  });

  it('9 -> 10: a converted box does not cast, whatever the old file said, in its base light or in any shot', () => {
    const v9 = sceneV9With({ id: 'S', lightType: 'softbox', width: 0.9, height: 1.2, intensity: 15000, castShadow: true }, { castShadow: true, intensity: 7500 });
    const doc = opened(v9);
    const n = doc.nodes.S as LightNode;
    expect(n.castShadow).toBe(false);
    const o = doc.shots.shot!.overrides.S!;
    expect(o).not.toHaveProperty('castShadow');
    expect((o.intensity as number) * softboxOutputFactor(n.modifier!)).toBeCloseTo(7500, 6);
    // A panel (not converted) keeps its own.
    const panel = opened(sceneV9With({ id: 'P', lightType: 'softbox', width: 0.3, height: 0.3, castShadow: true }, { castShadow: true }));
    expect((panel.nodes.P as LightNode).castShadow).toBe(true);
    expect(panel.shots.shot!.overrides.P).toEqual({ castShadow: true });
  });

  it('9 -> 10: a 0.3 m soft box becomes a panel, unchanged', () => {
    const v9 = sceneV9With({ id: 'P', lightType: 'softbox', width: 0.3, height: 0.3, intensity: 3000, castShadow: false });
    const n = opened(v9).nodes.P as LightNode;
    expect(n).toMatchObject({ lightType: 'panel', width: 0.3, height: 0.3, intensity: 3000, castShadow: false, modifier: null });
  });

  it('9 -> 10: a 3 x 3 m soft box stays a panel (outside 20–200 cm)', () => {
    for (const [width, height] of [[3, 3], [1.2, 0.1], [2.5, 1]]) {
      const n = opened(sceneV9With({ id: 'P', lightType: 'softbox', width, height, intensity: 9000, castShadow: false })).nodes.P as LightNode;
      expect(n, `${width} x ${height}`).toMatchObject({ lightType: 'panel', width, height, intensity: 9000, modifier: null });
    }
  });

  it('9 -> 10: the 0.6 m threshold converts a box whose larger side is 0.6 m, and not one just under it', () => {
    expect((opened(sceneV9With({ id: 'S', lightType: 'softbox', width: 0.6, height: 0.2 })).nodes.S as LightNode).lightType).toBe('mono');
    expect((opened(sceneV9With({ id: 'S', lightType: 'softbox', width: 0.59, height: 0.59 })).nodes.S as LightNode).lightType).toBe('panel');
  });

  it('9 -> 10: every other light gets modifier null', () => {
    for (const lightType of ['spot', 'point', 'sun'] as const) {
      const v9 = sceneV9With({ id: 'L', lightType, intensity: 1234 });
      const n = opened(v9).nodes.L as LightNode;
      expect(n, lightType).toEqual({ ...(v9.nodes.L as object), modifier: null });
    }
  });

  /** Light out of a converted box as a share of what the old soft box gave: 1 means the same light out. */
  const lightOutRatio = (intensity: number, modifier: unknown, old: number) => (intensity * softboxOutputFactor(modifier as Softbox)) / old;

  it('9 -> 10: a box of another size keeps its own light out (its own factor, not the default box’s)', () => {
    for (const [width, height] of [[0.6, 0.2], [0.6, 0.6], [0.2, 2], [1.5, 1.2], [2, 2], [1.1, 0.7]] as const) {
      const n = opened(sceneV9With({ id: 'S', lightType: 'softbox', width, height, intensity: 9000 })).nodes.S as LightNode;
      expect(n.lightType, `${width} x ${height}`).toBe('mono');
      expect(lightOutRatio(n.intensity, n.modifier, 9000), `${width} x ${height}`).toBeCloseTo(1, 9);
    }
  });

  it('9 -> 10: a shot override of a converted box width/height becomes a modifier override; intensity is divided by that box’s factor', () => {
    const v9 = sceneV9With({ id: 'S', lightType: 'softbox', width: 0.9, height: 1.2, intensity: 15000, castShadow: false }, { width: 1.5, intensity: 30000 });
    const doc = opened(v9);
    const o = doc.shots.shot!.overrides.S!;
    expect(o.width).toBeUndefined();
    expect(o.height).toBeUndefined();
    expect(o.modifier).toEqual({ ...SOFTBOX_DEFAULTS, widthCm: 150, heightCm: 120, showBody: false });
    expect(lightOutRatio(o.intensity!, o.modifier, 30000)).toBeCloseTo(1, 9);
  });

  it('9 -> 10: an override that only resizes a converted box gets an intensity too, so the shot keeps the base light out', () => {
    const v9 = sceneV9With({ id: 'S', lightType: 'softbox', width: 0.9, height: 1.2, intensity: 15000 }, { height: 0.6, visible: false });
    const o = opened(v9).shots.shot!.overrides.S!;
    expect(o).toMatchObject({ visible: false, modifier: { ...SOFTBOX_DEFAULTS, widthCm: 90, heightCm: 60, showBody: false } });
    expect(o.height).toBeUndefined();
    expect(lightOutRatio(o.intensity!, o.modifier, 15000)).toBeCloseTo(1, 9);
  });

  it('9 -> 10: a lone intensity override of a converted box is divided by the base box’s factor', () => {
    const lone = sceneV9With({ id: 'S', lightType: 'softbox', width: 0.6, height: 0.6, intensity: 15000 }, { intensity: 600 });
    const doc = opened(lone);
    const o = doc.shots.shot!.overrides.S!;
    expect(o.modifier).toBeUndefined();
    expect(lightOutRatio(o.intensity!, (doc.nodes.S as LightNode).modifier, 600)).toBeCloseTo(1, 9);
  });

  it('9 -> 10: a converted size is whole centimetres (1.1 m is 110 cm), and an override outside the box’s range is clamped to it', () => {
    const v9 = sceneV9With({ id: 'S', lightType: 'softbox', width: 1.1, height: 0.7 }, { width: 3, height: 0.1 });
    const doc = opened(v9);
    expect((doc.nodes.S as LightNode).modifier).toMatchObject({ widthCm: 110, heightCm: 70 });
    expect(doc.shots.shot!.overrides.S!.modifier).toMatchObject({ widthCm: 200, heightCm: 20 });
  });

  it('9 -> 10: overrides of a panel, or of another light, are left as they were', () => {
    const panel = sceneV9With({ id: 'P', lightType: 'softbox', width: 0.3, height: 0.3, intensity: 3000 }, { width: 0.4, intensity: 10 });
    expect(opened(panel).shots.shot!.overrides.P).toEqual({ width: 0.4, intensity: 10 });
    const spot = sceneV9With({ id: 'L', lightType: 'spot' }, { intensity: 10, coneDeg: 20 });
    expect(opened(spot).shots.shot!.overrides.L).toEqual({ intensity: 10, coneDeg: 20 });
  });

  it('9 -> 10: the written-out box factor is the converted box’s output factor at every size (as the model was when version 10 shipped)', () => {
    // If the soft box model changes later, pin v10BoxFactor to literal values instead: the migration must not follow the live model.
    for (let w = 20; w <= 200; w += 10) {
      for (let h = 20; h <= 200; h += 10) {
        expect(Math.abs(v10BoxFactor(w, h) - softboxOutputFactor({ ...SOFTBOX_DEFAULTS, widthCm: w, heightCm: h, showBody: false })), `${w} x ${h}`).toBeLessThan(1e-9);
      }
    }
    expect(v10BoxFactor(90, 120)).toBeCloseTo(0.3176721483545665, 12);
  });

  it('a version 1 scene still opens through every migration, its lights with no modifier', () => {
    const v1 = { version: 1, metadata: { title: 'T', author: '', created: 1, modified: 1 },
      nodes: { l: { ...sceneV9With({ id: 'l', lightType: 'spot' }).nodes.l as object, gel: undefined, target: undefined } }, nodeOrder: ['l'], shots: {}, shotOrder: [] };
    const doc = opened(v1);
    expect(doc.version).toBe(10);
    expect((doc.nodes.l as LightNode).modifier).toBeNull();
  });

  it('round-trips a monolight and a Fresnel with a soft box, on the node and in a shot override', () => {
    const d = lit();
    d.nodes.mono = { ...createLight('mono', 'Mono'), id: 'mono', modifier: { ...SOFTBOX_DEFAULTS } };
    d.nodeOrder.push('mono');
    light(d).modifier = { ...SOFTBOX_DEFAULTS, grid: true, gridDeg: 20 };
    d.shots.s!.overrides.mono = { modifier: null };
    d.shots.s!.overrides.l = { modifier: { ...SOFTBOX_DEFAULTS, widthCm: 30 } };
    expect(parseScene(serializeScene(d))).toEqual({ ok: true, doc: d });
  });

  it('rejects a modifier on a sun, point or panel', () => {
    for (const lightType of ['sun', 'point', 'panel'] as const) {
      const d = lit();
      d.nodes.bad = { ...createLight(lightType, 'Bad'), id: 'bad', modifier: { ...SOFTBOX_DEFAULTS } };
      d.nodeOrder.push('bad');
      const r = parseScene(JSON.stringify(d));
      expect(r, lightType).toMatchObject({ ok: false, reason: 'invalid' });
      expect((r as { message: string }).message, lightType).toMatch(/light bad is a (sun|point|panel)/);
    }
  });

  it('rejects a shot override giving a panel a modifier (a null modifier is no modifier)', () => {
    const d = lit();
    d.nodes.p2 = { ...createLight('panel', 'Panel'), id: 'p2' };
    d.nodeOrder.push('p2');
    d.shots.s!.overrides.p2 = { modifier: { ...SOFTBOX_DEFAULTS } };
    expect(parseScene(JSON.stringify(d))).toMatchObject({ ok: false, reason: 'invalid', message: expect.stringMatching(/p2/) });
    d.shots.s!.overrides.p2 = { modifier: null };
    expect(parseScene(JSON.stringify(d))).toMatchObject({ ok: true });
  });

  it('rejects a modifier overridden on a prop, and a malformed modifier', () => {
    const d = lit();
    d.shots.s!.overrides.p = { modifier: null } as never;
    expect(parseScene(JSON.stringify(d))).toMatchObject({ ok: false, reason: 'invalid' });
    const bad = lit();
    light(bad).modifier = { ...SOFTBOX_DEFAULTS, widthCm: 500 };
    expect(parseScene(JSON.stringify(bad))).toMatchObject({ ok: false, reason: 'invalid' });
  });
});
