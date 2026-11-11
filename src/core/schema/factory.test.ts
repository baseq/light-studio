import { describe, it, expect } from 'vitest';
import { createEmptyScene, createProp, newId } from './factory';

describe('factory', () => {
  it('creates an empty scene', () => {
    expect(createEmptyScene('My scene', 5)).toEqual({
      version: 1,
      metadata: { title: 'My scene', author: '', created: 5, modified: 5 },
      nodes: {}, nodeOrder: [], shots: {}, shotOrder: [],
    });
  });
  it.each(['box', 'sphere', 'cylinder', 'plane'] as const)('rests a %s on the floor', (shape) => {
    const p = createProp(shape, 'N');
    expect(p.transform.position).toEqual({ x: 0, y: 0.5, z: 0 });
    expect(p.transform.rotation).toEqual({ x: 0, y: 0, z: 0, w: 1 });
    expect(p).toMatchObject({ kind: 'prop', parentId: null, visible: true, color: '#b8b8b8' });
  });
  it('gives each node a distinct id', () => {
    expect(createProp('box', 'a').id).not.toBe(createProp('box', 'b').id);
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
