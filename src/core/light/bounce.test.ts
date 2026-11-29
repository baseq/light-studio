import { describe, expect, it } from 'vitest';
import { blocked, computeBounce, floorIlluminance, floorPatch, illuminanceAt, type BounceInput, type BounceLight, type BounceSurface, type Occluder } from './bounce';
import { spotCandela } from './photometry';
import { gelTransmission } from './gels';
import type { Gel } from './gels';

const Z = { x: 0, y: 0, z: 1 };
const UP = { x: 0, y: 1, z: 0 };
const X = { x: 1, y: 0, z: 0 };
const WHITE = { r: 1, g: 1, b: 1 };

/** A spot of `candela` on axis at (0, 1, 2), aimed straight along -Z (at a wall at z = 0, 2 m away). */
function spot(candela: number, gel: Gel = { kind: 'none' }): BounceLight {
  return { id: 'spot', lightType: 'spot', position: { x: 0, y: 1, z: 2 }, direction: { x: 0, y: 0, z: -1 }, intensity: candela / spotCandela(1, 40, 0.2), colorKelvin: 5600, gel, coneDeg: 40, penumbra: 0.2, width: 1, height: 1 };
}

/** A wall's face toward +Z at z = 0, 4 m wide and 2.5 m high, centred at (0, 1, 0), white, reflecting `reflectance`. */
function wallFace(reflectance = 0.85, normal = Z): BounceSurface {
  return { id: 'wall:+z', nodeId: 'wall', twoSided: false, reflectance, color: WHITE, centre: { x: 0, y: 1, z: 0 }, normal, xAxis: X, width: 4, height: 2.5 };
}

const wallBox: Occluder = { nodeId: 'wall', centre: { x: 0, y: 1.25, z: -0.05 }, axes: [X, UP, Z], half: { x: 2, y: 1.25, z: 0.05 } };

function input(over: Partial<BounceInput> = {}): BounceInput {
  return { lights: [spot(1000)], surfaces: [wallFace()], occluders: [wallBox], floor: null, bounce: true, budget: 12, ...over };
}

describe('the bounce pass', () => {
  it('a 1000 cd spot aimed straight at a white wall 2 m away gives 250 lx at its centre and a source of 250 x 0.85 / pi nits', () => {
    const { sources } = computeBounce(input());
    expect(sources).toHaveLength(1);
    const s = sources[0]!;
    expect(s.kind).toBe('bounce');
    expect(s.lightId).toBe('spot');
    expect(s.irradiance).toBeCloseTo(250, 6);
    expect(s.luminance).toBeCloseTo((250 * 0.85) / Math.PI, 6);
    // The size of the surface, on it (just in front), facing out on the light's side.
    expect(s.width).toBe(4);
    expect(s.height).toBe(2.5);
    expect(s.normal).toEqual(Z);
    expect(s.centre.z).toBeCloseTo(0.02, 9);
    expect(s.flux).toBeCloseTo(s.luminance * 10, 6);
    // A white surface lit by a light without a gel: the light's own colour, at luminance 1.
    expect(0.2126 * s.color.r + 0.7152 * s.color.g + 0.0722 * s.color.b).toBeCloseTo(1, 9);
  });

  it('gives no source when the ray from the light to the surface is blocked', () => {
    const inTheWay: Occluder = { nodeId: 'box', centre: { x: 0, y: 1, z: 1 }, axes: [X, UP, Z], half: { x: 0.2, y: 0.2, z: 0.2 } };
    expect(computeBounce(input({ occluders: [wallBox, inTheWay] })).sources).toEqual([]);
    // Beside the line, the same box is not in the way.
    const beside: Occluder = { ...inTheWay, centre: { x: 1, y: 1, z: 1 } };
    expect(computeBounce(input({ occluders: [wallBox, beside] })).sources).toHaveLength(1);
  });

  it('gives no source for a surface facing away from the light; a two-sided one bounces from the side that faces it', () => {
    expect(computeBounce(input({ surfaces: [wallFace(0.85, { x: 0, y: 0, z: -1 })] })).sources).toEqual([]);
    const board = { ...wallFace(0.85, { x: 0, y: 0, z: -1 }), twoSided: true, nodeId: 'board' };
    const [s] = computeBounce(input({ surfaces: [board], occluders: [] })).sources;
    expect(s?.normal).toEqual(Z);
    expect(s?.luminance).toBeCloseTo((250 * 0.85) / Math.PI, 6);
  });

  it('carries the gel’s colour and transmission through', () => {
    const ctb: Gel = { kind: 'named', id: 'ctb-full' };
    const [s] = computeBounce(input({ lights: [spot(1000, ctb)] })).sources;
    expect(s!.irradiance).toBeCloseTo(250 * gelTransmission(ctb), 6);
    expect(s!.luminance).toBeCloseTo(((250 * 0.85) / Math.PI) * gelTransmission(ctb), 6);
    const [plain] = computeBounce(input()).sources;
    // Bluer than the ungelled light's bounce.
    expect(s!.color.b / s!.color.r).toBeGreaterThan(plain!.color.b / plain!.color.r);
    // A red gel's bounce is red.
    const [red] = computeBounce(input({ lights: [spot(1000, { kind: 'custom', color: '#ff0000' })] })).sources;
    expect(red!.color.r).toBeGreaterThan(4 * red!.color.g);
    expect(red!.color.r).toBeGreaterThan(4 * red!.color.b);
  });

  it('tints a bounce by the surface’s colour: a green wall bounces green light, dimmed by what green passes of the light', () => {
    const green = { ...wallFace(0.5), color: { r: 0, g: 1, b: 0 } };
    const [s] = computeBounce(input({ surfaces: [green] })).sources;
    expect(s!.color.r).toBeCloseTo(0, 9);
    expect(s!.color.b).toBeCloseTo(0, 9);
    expect(s!.color.g).toBeCloseTo(1 / 0.7152, 6);
    expect(s!.luminance).toBeGreaterThan(0);
    expect(s!.luminance).toBeLessThan((250 * 0.5) / Math.PI);
  });

  it('keeps only the strongest N sources by flux (luminance x area)', () => {
    const faces = [1, 3, 2].map((w, i): BounceSurface => ({ ...wallFace(), id: `face${i}`, nodeId: `n${i}`, width: w, height: 1, centre: { x: -1.5 + i * 1.5, y: 1, z: 0 } }));
    const { sources } = computeBounce(input({ surfaces: faces, occluders: [], budget: 2, lights: [{ ...spot(1000), coneDeg: 160, penumbra: 0 }] }));
    expect(sources.map((s) => s.id)).toEqual(['face1:spot', 'face2:spot']);
    expect(computeBounce(input({ budget: 0 })).sources).toEqual([]);
  });

  it('gives nothing with bounce off', () => {
    expect(computeBounce(input({ bounce: false })).sources).toEqual([]);
  });
});

describe('the floor', () => {
  const floor = { reflectance: 0.3, color: WHITE, bounds: { width: 20, depth: 20, height: 8 }, content: null };
  const down: BounceLight = { ...spot(1000), position: { x: 1, y: 3, z: 0 }, direction: { x: 0, y: -1, z: 0 } };

  it('a spot aimed down lights a patch centred under its axis, as wide as its beam there, holding no more light than its beam', () => {
    const p = floorPatch(down, floor)!;
    expect(p.centre).toEqual({ x: 1, y: 0, z: 0 });
    const across = 3 * Math.tan((20 * Math.PI) / 180);
    expect(p.width).toBeCloseTo(2 * across, 9);
    expect(p.height).toBeCloseTo(2 * across, 9);
    const { sources } = computeBounce(input({ surfaces: [], occluders: [], lights: [down], floor }));
    expect(sources).toHaveLength(1);
    const s = sources[0]!;
    expect(s.normal).toEqual(UP);
    // The mean over a 3 x 3 grid of points on the patch (each lit here), no more than the beam brings.
    const mean = floorIlluminance(down, p, [], new Set());
    expect(mean).toBeLessThan(1000 / 9);
    expect(mean).toBeGreaterThan(0.5 * (1000 / 9));
    expect(s.irradiance).toBeCloseTo(Math.min(mean, down.intensity / (p.width * p.height)), 6);
    expect(s.luminance).toBeCloseTo((s.irradiance * 0.3) / Math.PI, 6);
  });

  it('a box standing where the light is aimed shades only its part of the patch: the floor still bounces', () => {
    const p = floorPatch(down, floor)!;
    const under: Occluder = { nodeId: 'box', centre: { x: 1, y: 0.2, z: 0 }, axes: [X, UP, Z], half: { x: 0.2, y: 0.2, z: 0.2 } };
    const open = floorIlluminance(down, p, [], new Set());
    const shaded = floorIlluminance(down, p, [under], new Set());
    // A 40 cm box covers the middle point of nine (the patch is 2.18 m across: its other points are 0.73 m out).
    expect(shaded).toBeGreaterThan(0.7 * open);
    expect(shaded).toBeLessThan(open);
    expect(computeBounce(input({ surfaces: [], occluders: [under], lights: [down], floor })).sources).toHaveLength(1);
  });

  it('a slanted spot’s pool is longer along the floor; a bulb lights the floor below it; patches stay inside the bounds', () => {
    const slant = floorPatch({ ...down, direction: { x: 0.6, y: -0.8, z: 0 } }, floor)!;
    expect(slant.width).toBeGreaterThan(slant.height); // stretched along x, the way it slants
    expect(slant.centre.x).toBeCloseTo(1 + 3 * (0.6 / 0.8), 9);
    const bulb = floorPatch({ ...down, lightType: 'point', position: { x: 2, y: 2, z: 0 } }, floor)!;
    expect(bulb.centre).toEqual({ x: 2, y: 0, z: 0 });
    expect(bulb.width).toBeCloseTo(4, 9);
    const nearEdge = floorPatch({ ...down, lightType: 'point', position: { x: 9.5, y: 2, z: 0 } }, floor)!;
    expect(nearEdge.centre.x + nearEdge.width / 2).toBeCloseTo(10, 9);
    expect(floorPatch({ ...down, position: { x: 0, y: -1, z: 0 } }, floor)).toBeNull();
  });

  it('a sun lights the floor around the content, at its lux times the cosine', () => {
    const sun: BounceLight = { ...down, lightType: 'sun', position: { x: 0, y: 10, z: 0 }, intensity: 1000 };
    const p = floorPatch(sun, { ...floor, content: { min: { x: -1, y: 0, z: -2 }, max: { x: 1, y: 1, z: 2 } } })!;
    expect(p.width).toBeCloseTo(4, 9);
    expect(p.height).toBeCloseTo(6, 9);
    expect(illuminanceAt(sun, { x: 0, y: 0, z: 0 }, UP).lux).toBeCloseTo(1000, 9);
    const low: BounceLight = { ...sun, position: { x: 10, y: 10, z: 0 } };
    expect(illuminanceAt(low, { x: 0, y: 0, z: 0 }, UP).lux).toBeCloseTo(1000 * Math.SQRT1_2, 9);
  });
});

describe('visibility', () => {
  const box: Occluder = { nodeId: 'b', centre: { x: 0, y: 0, z: 0 }, axes: [X, UP, Z], half: { x: 0.5, y: 0.5, z: 0.5 } };
  it('a segment through a box is blocked; one past it, ending on it or starting inside it, or ignoring it, is not', () => {
    expect(blocked({ x: -2, y: 0, z: 0 }, { x: 2, y: 0, z: 0 }, [box])).toBe(true);
    expect(blocked({ x: -2, y: 1, z: 0 }, { x: 2, y: 1, z: 0 }, [box])).toBe(false);
    expect(blocked({ x: -2, y: 0, z: 0 }, { x: -0.5, y: 0, z: 0 }, [box])).toBe(false);
    expect(blocked({ x: 0, y: 0, z: 0 }, { x: 2, y: 0, z: 0 }, [box])).toBe(false);
    expect(blocked({ x: -2, y: 0, z: 0 }, { x: 2, y: 0, z: 0 }, [box], new Set(['b']))).toBe(false);
  });
  it('a turned box blocks along its own axes', () => {
    const c = Math.SQRT1_2;
    const turned: Occluder = { ...box, axes: [{ x: c, y: 0, z: -c }, UP, { x: c, y: 0, z: c }], half: { x: 2, y: 0.5, z: 0.05 } };
    // A thin slab along the diagonal x = -z: crossed by a line along x at z = 0.5, missed by one at z = 3.
    expect(blocked({ x: -3, y: 0, z: 0.5 }, { x: 3, y: 0, z: 0.5 }, [turned])).toBe(true);
    expect(blocked({ x: -3, y: 0, z: 3 }, { x: 3, y: 0, z: 3 }, [turned])).toBe(false);
  });
});
