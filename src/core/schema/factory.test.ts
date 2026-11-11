import { describe, it, expect } from 'vitest';
import { createEmptyScene, createLight, createModel, createProp, DEFAULT_ENVIRONMENT, newId } from './factory';

describe('factory', () => {
  it('creates an empty scene', () => {
    expect(createEmptyScene('My scene', 5)).toEqual({
      version: 2,
      metadata: { title: 'My scene', author: '', created: 5, modified: 5 },
      nodes: {}, nodeOrder: [], shots: {}, shotOrder: [], assets: {}, environment: DEFAULT_ENVIRONMENT,
    });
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
      width: 1, height: 1, castShadow: true, shadowMapSize: 1024,
      transform: { position: { x: 0, y: 2, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 } },
    });
    expect(createLight('sun', 'Sun').intensity).toBe(100000);
    expect(createLight('softbox', 'Box').castShadow).toBe(false);
    expect(createLight('point', 'Bulb').castShadow).toBe(true);
  });
  it('gives an empty scene its own environment object', () => {
    const a = createEmptyScene('a', 1);
    a.environment.exposureEv = 3;
    expect(DEFAULT_ENVIRONMENT.exposureEv).toBe(8);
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
