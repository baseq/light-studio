import { describe, it, expect } from 'vitest';
import { createBoard, createCamera, createEmptyScene, createLight, createModel, createProp, DEFAULT_ENVIRONMENT, EXPOSURE_SHIFT_V4, freshEnvironment, newId, V2_DEFAULT_EXPOSURE_EV } from './factory';
import { parseScene } from './parse';

describe('factory', () => {
  it('creates an empty scene', () => {
    expect(createEmptyScene('My scene', 5)).toEqual({
      version: 10,
      metadata: { title: 'My scene', author: '', created: 5, modified: 5 },
      nodes: {}, nodeOrder: [], shots: {}, shotOrder: [], assets: {}, environment: DEFAULT_ENVIRONMENT, activeCameraId: null,
      bounds: { width: 20, depth: 20, height: 8 },
      bounce: true,
    });
  });
  it('creates an empty scene with the bounds it is given, its own copy', () => {
    const chosen = { width: 6, depth: 6, height: 3 };
    const d = createEmptyScene('Room', 5, chosen);
    expect(d.bounds).toEqual(chosen);
    expect(d.bounds).not.toBe(chosen);
  });
  it.each(['box', 'sphere', 'cylinder', 'plane'] as const)('rests a %s on the floor', (shape) => {
    const p = createProp(shape, 'N');
    expect(p.transform.position).toEqual({ x: 0, y: 0.5, z: 0 });
    expect(p.transform.rotation).toEqual({ x: 0, y: 0, z: 0, w: 1 });
    expect(p).toMatchObject({ kind: 'prop', parentId: null, visible: true, color: '#b8b8b8', surface: 'paint', castShadow: true, receiveShadow: true });
  });
  it('gives each node a distinct id', () => {
    expect(createProp('box', 'a').id).not.toBe(createProp('box', 'b').id);
  });
});

describe('model and light factories', () => {
  it('creates a model that shares its asset id and casts and receives shadows', () => {
    expect(createModel('h'.repeat(64), 'Chair')).toMatchObject({ kind: 'model', assetId: 'h'.repeat(64), castShadow: true, receiveShadow: true, parentId: null });
  });
  it('creates lights with the documented defaults', () => {
    expect(createLight('spot', 'Key')).toMatchObject({
      kind: 'light', lightType: 'spot', enabled: true, colorKelvin: 5600, intensity: 1000, coneDeg: 40, penumbra: 0.2,
      width: 1, height: 1, gel: { kind: 'none' }, castShadow: true, shadowMapSize: 1024, target: null, modifier: null,
      transform: { position: { x: 0, y: 2, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 } },
    });
    expect(createLight('sun', 'Sun').intensity).toBe(100000);
    expect(createLight('panel', 'Panel').castShadow).toBe(false);
    expect(createLight('mono', 'Mono').castShadow).toBe(true);
    expect(createLight('point', 'Bulb').castShadow).toBe(true);
  });
  it('createLight: modifier null; a panel does not cast', () => {
    expect(createLight('mono', 'M').modifier).toBeNull();
    expect(createLight('spot', 'S').modifier).toBeNull();
    expect(createLight('panel', 'P').castShadow).toBe(false);
  });
  it('gives an empty scene its own environment object', () => {
    const a = createEmptyScene('a', 1);
    a.environment.exposureEv = 3;
    expect(DEFAULT_ENVIRONMENT.exposureEv).toBe(8 + Math.log2(1.2 / 0.694));
  });
  it('a new scene starts at the old default exposure of EV 8 raised by exactly the shift the migration adds, so new and migrated scenes agree', () => {
    expect(EXPOSURE_SHIFT_V4).toBe(Math.log2(1.2 / 0.694));
    expect(DEFAULT_ENVIRONMENT.exposureEv).toBe(V2_DEFAULT_EXPOSURE_EV + EXPOSURE_SHIFT_V4);
    expect(DEFAULT_ENVIRONMENT.exposureEv.toFixed(2)).toBe('8.79');
    const v3 = { ...createEmptyScene('T', 1), version: 3, environment: { ...freshEnvironment(), exposureEv: 8 } };
    const migrated = parseScene(JSON.stringify(v3));
    expect(migrated.ok && migrated.doc.environment.exposureEv).toBe(DEFAULT_ENVIRONMENT.exposureEv);
  });
  it('creates a camera with the documented defaults: full frame, 35 mm, f/2.8, focus 3 m, ISO 800, 180 degrees at 24 fps, no ND, 16:9', () => {
    const c = createCamera('Camera 1');
    expect(c).toEqual({
      id: c.id, kind: 'camera', name: 'Camera 1', parentId: null, visible: true,
      // Standing eye height, 4 m back from the origin, looking along -Z (the identity rotation): toward the origin.
      transform: { position: { x: 0, y: 1.6, z: 4 }, rotation: { x: 0, y: 0, z: 0, w: 1 }, scale: { x: 1, y: 1, z: 1 } },
      sensorPreset: 'full-frame', sensorWidth: 36, sensorHeight: 24,
      focalLength: 35, fNumber: 2.8, focusDistance: 3, iso: 800, shutterAngle: 180, frameRate: 24, ndStops: 0, frameGuide: '16:9', target: null,
    });
    expect(createCamera('x').id).not.toBe(c.id);
  });
});

describe('bounce boards', () => {
  it('creates a white 4x4 ft board on its stand, free (no target), at the top level', () => {
    const b = createBoard('Bounce board 1');
    expect(b).toMatchObject({ kind: 'board', name: 'Bounce board 1', parentId: null, visible: true, size: '4x4', surface: 'white', target: null });
    expect(b.transform.position).toEqual({ x: 0, y: 1.3, z: 0 });
    expect(b.transform.scale).toEqual({ x: 1, y: 1, z: 1 });
    expect(parseScene(JSON.stringify({ ...createEmptyScene('T', 1), nodes: { [b.id]: b }, nodeOrder: [b.id] }))).toMatchObject({ ok: true });
  });
});

describe('newId without crypto.randomUUID (plain-HTTP LAN address)', () => {
  afterEach(() => vi.unstubAllGlobals());
  it('builds RFC 4122 v4 ids from getRandomValues', () => {
    const real = globalThis.crypto;
    vi.stubGlobal('crypto', { getRandomValues: real.getRandomValues.bind(real) });
    const ids = Array.from({ length: 50 }, () => newId());
    for (const id of ids) expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
