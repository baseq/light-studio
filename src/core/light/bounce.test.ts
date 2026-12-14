import { describe, expect, it } from 'vitest';
import { blocked, computeBounce, floorIlluminance, floorPatch, frameCoverage, FRAME_SPOT_SHARE, withFrameShadows, illuminanceAt, lumensOf, type BounceInput, type BounceLight, type BounceSurface, type Diffuser, type Occluder } from './bounce';
import { spotCandela } from './photometry';
import { DEFAULT_FLOOR, GROUND_ALBEDO } from './bounce';
import { gelTransmission } from './gels';
import { emitterOf, type AreaEmitter } from './emitter';
import { SOFTBOX_DEFAULTS, softboxOutputFactor, type Softbox } from './modifiers/softbox';
import type { Gel } from './gels';

const Z = { x: 0, y: 0, z: 1 };
const UP = { x: 0, y: 1, z: 0 };
const X = { x: 1, y: 0, z: 0 };
const WHITE = { r: 1, g: 1, b: 1 };

/** A spot of `candela` on axis at (0, 1, 2), aimed straight along -Z (at a wall at z = 0, 2 m away). */
function spot(candela: number, gel: Gel = { kind: 'none' }): BounceLight {
  return { id: 'spot', lightType: 'spot', position: { x: 0, y: 1, z: 2 }, direction: { x: 0, y: 0, z: -1 }, intensity: candela / spotCandela(1, 40, 0.2), colorKelvin: 5600, gel, coneDeg: 40, penumbra: 0.2, width: 1, height: 1, modifier: null };
}

/** A wall's face toward +Z at z = 0, 4 m wide and 2.5 m high, centred at (0, 1, 0), white, reflecting `reflectance`. */
function wallFace(reflectance = 0.85, normal = Z): BounceSurface {
  return { id: 'wall:+z', nodeId: 'wall', twoSided: false, reflectance, color: WHITE, centre: { x: 0, y: 1, z: 0 }, normal, xAxis: X, width: 4, height: 2.5 };
}

const wallBox: Occluder = { nodeId: 'wall', centre: { x: 0, y: 1.25, z: -0.05 }, axes: [X, UP, Z], half: { x: 2, y: 1.25, z: 0.05 } };

function input(over: Partial<BounceInput> = {}): BounceInput {
  return { lights: [spot(1000)], surfaces: [wallFace()], occluders: [wallBox], frames: [], floor: null, bounce: true, budget: 12, ...over };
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
  it('bounces, by default, at the albedo the Lit ground is drawn with: 0.18, neutral', () => {
    expect(GROUND_ALBEDO).toBe(0.18);
    expect(DEFAULT_FLOOR).toEqual({ reflectance: 0.18, color: { r: 1, g: 1, b: 1 } });
  });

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

describe('diffusion frames (M3 Task 5c-2)', () => {
  /** A frame `w` by `h` metres at `centre`, facing +Z (toward a light on +Z), of transmission `t`. */
  const frame = (centre = { x: 0, y: 1, z: 1 }, w = 4, h = 4, t = 0.5): Diffuser => ({ id: 'f', nodeId: 'f', transmission: t, centre, normal: Z, xAxis: X, width: w, height: h })

  it('coverage: a frame covering the whole cone gives 1, one off to the side 0, one covering half about 0.5', () => {
    const light = spot(1000)
    // 1 m in front of the spot (40 degree cone: its beam is 0.73 m across there).
    expect(frameCoverage(light, frame())).toBeCloseTo(1, 9)
    expect(frameCoverage(light, frame({ x: 3, y: 1, z: 1 }, 1, 1))).toBe(0)
    // Its left edge on the axis: half the beam.
    expect(Math.abs(frameCoverage(light, frame({ x: 2, y: 1, z: 1 }, 4, 4)) - 0.5)).toBeLessThan(0.02)
    // Behind the light: nothing.
    expect(frameCoverage(light, frame({ x: 0, y: 1, z: 3 }))).toBe(0)
  })

  it('coverage of a bulb is the frame’s solid angle as a share of the whole sphere (it shines all round); of a sun, all of it', () => {
    const bulb: BounceLight = { ...spot(1000), lightType: 'point' }
    const f = frameCoverage(bulb, frame({ x: 0, y: 1, z: 1 }, 2, 2))
    // A 2 m square 1 m away, on its axis, subtends 4 asin(1/2) = 2 pi / 3 sr: a sixth of the sphere.
    expect(f).toBeCloseTo(1 / 6, 9)
    const sun: BounceLight = { ...spot(1000), lightType: 'sun', position: { x: 0, y: 10, z: 10 } }
    expect(frameCoverage(sun, frame())).toBe(1)
  })

  it('a diffused light keeps (1 - f) of its output; the frame becomes a source of E x T / pi facing away from the light', () => {
    const half = frame({ x: 2, y: 1, z: 1 }, 4, 4, 0.5)
    const f = frameCoverage(spot(1000), half)
    const { sources, keep } = computeBounce(input({ surfaces: [], occluders: [], frames: [half] }))
    expect(keep.spot).toBeCloseTo(1 - f, 12)
    const s = sources.find((x) => x.kind === 'frame')!
    expect(s.normal).toEqual({ x: 0, y: 0, z: -1 })
    expect(s.width * s.height).toBe(16)
    expect(s.luminance).toBeCloseTo((s.irradiance * 0.5) / Math.PI, 9)
    // The irradiance on the frame: the flux it covers spread over it.
    expect(s.irradiance).toBeGreaterThan(0)
    expect(s.irradiance).toBeCloseTo((f * spot(1000).intensity) / 16, 9)
  })

  it('a small frame in the middle of the beam passes E x T / pi, E about the illuminance at its centre', () => {
    const light = { ...spot(1000), coneDeg: 160, penumbra: 0, intensity: 1000 / spotCandela(1, 160, 0) }
    const small = frame({ x: 0, y: 1, z: 1 }, 0.2, 0.2, 0.8)
    const { sources, keep } = computeBounce(input({ lights: [light], surfaces: [], occluders: [], frames: [small] }))
    const s = sources.find((x) => x.kind === 'frame')!
    // 1000 cd at 1 m on axis; the frame's mean, a little less towards its edges (within 2%).
    expect(s.irradiance / 1000).toBeGreaterThan(0.98)
    expect(s.irradiance / 1000).toBeLessThanOrEqual(1)
    expect(s.luminance).toBeCloseTo((s.irradiance * 0.8) / Math.PI, 9)
    expect(keep.spot).toBeGreaterThan(0.95)
  })

  it('conserves energy: what a frame passes on is what its light loses, times the transmission (a bulb, a spot, a panel)', () => {
    const big = frame({ x: 0, y: 1, z: 1 }, 2, 2, 0.65)
    for (const light of [{ ...spot(1000), lightType: 'point' as const }, spot(1000), { ...spot(1000), lightType: 'panel' as const }]) {
      const { sources, keep } = computeBounce(input({ lights: [light], surfaces: [], occluders: [], frames: [big] }))
      const s = sources.find((x) => x.kind === 'frame')!
      // A white light (luminance 1): the frame gives out pi L A lumens.
      const passed = Math.PI * s.luminance * 4
      const lost = (1 - keep.spot!) * light.intensity
      expect(Math.abs(passed / (0.65 * lost) - 1), light.lightType).toBeLessThan(0.02)
    }
  })

  it('a frame source cut by the budget does not dim its light', () => {
    const tiny = frame({ x: 0, y: 1, z: 1 }, 0.05, 0.05)
    const other = { ...tiny, id: 'g', nodeId: 'g', centre: { x: 0, y: 1, z: 1.5 }, width: 0.3, height: 0.3 }
    const light2 = { ...spot(1000), id: 'b', position: { x: 5, y: 1, z: 2 } }
    const r = computeBounce(input({ lights: [spot(1000), light2], surfaces: [], occluders: [], frames: [tiny, other], budget: 1 }))
    expect(r.sources).toHaveLength(1)
    expect(Object.keys(r.keep)).toEqual([r.sources[0]!.lightId])
    expect(computeBounce(input({ surfaces: [], occluders: [], frames: [tiny], budget: 0 })).keep).toEqual({})
  })

  it('keeps frames before any bounce source, then the strongest bounces; a frame diffuses with bounce light off too', () => {
    const tiny = frame({ x: 0, y: 1, z: 1 }, 0.05, 0.05)
    const { sources } = computeBounce(input({ frames: [tiny], budget: 1 }))
    expect(sources.map((s) => s.kind)).toEqual(['frame'])
    const both = computeBounce(input({ frames: [tiny], budget: 2 })).sources
    expect(both.map((s) => s.kind)).toEqual(['frame', 'bounce'])
    expect(both[1]!.flux).toBeGreaterThan(both[0]!.flux)
    expect(computeBounce(input({ frames: [tiny], bounce: false })).sources.map((s) => s.kind)).toEqual(['frame'])
  })

  it('a sun keeps all its output (a frame shades only what is under it, which a shadowless area light cannot show)', () => {
    const sun: BounceLight = { ...spot(1000), id: 'sun', lightType: 'sun', position: { x: 0, y: 10, z: 10 } }
    const r = computeBounce(input({ lights: [sun], surfaces: [], occluders: [], frames: [frame()] }))
    expect(r.keep.sun).toBeUndefined()
    expect(r.sources.some((s) => s.kind === 'frame')).toBe(true)
  })
})

describe('a frame’s shadow (review ruling B)', () => {
  const frame = (w = 2): Diffuser => ({ id: 'f', nodeId: 'f', transmission: 0.5, centre: { x: 0, y: 1, z: 1 }, normal: Z, xAxis: X, width: w, height: w })
  it('the strongest frame sources also get a soft spot light at the frame, sharing the frame’s light so the total is unchanged', () => {
    const { sources } = computeBounce(input({ surfaces: [], occluders: [], frames: [frame()] }))
    const { sources: split, spots } = withFrameShadows(sources, 1)
    expect(spots).toHaveLength(1)
    const s = sources[0]!
    const area = split[0]!
    const spot = spots[0]!
    expect(area.luminance).toBeCloseTo(s.luminance * (1 - FRAME_SPOT_SHARE), 12)
    // The spot's flux (its candela over its weighted solid angle) plus the dimmer area light's: the frame's pi L A.
    const spotFlux = spot.candela / spotCandela(1, spot.coneDeg, spot.penumbra)
    expect((spotFlux + Math.PI * area.luminance * 4) / (Math.PI * s.luminance * 4)).toBeCloseTo(1, 12)
    // Behind the cloth (on the light's side) where its 120 degree cone meets the frame's edges, shining the way the frame does, in its colour.
    expect(spot.direction).toEqual(s.normal)
    expect(spot.position.z).toBeCloseTo(s.centre.z + 1 / Math.tan(Math.PI / 3), 12)
    expect(spot.coneDeg).toBe(120)
    expect(spot.penumbra).toBe(1)
    expect(spot.color).toEqual(s.color)
    // Its shadow is soft by the frame's size (PCSS, src/engine/pcss.ts), measured from the cloth: the frame's two sides as the source, each
    // along its own axis, the cloth the spot's distance ahead of it. No cap: a larger frame, a softer shadow, however large.
    expect([spot.widthM, spot.heightM]).toEqual([2, 2])
    expect(spot.xAxis).toEqual(X)
    expect(spot.faceOffsetM).toBeCloseTo(1 / Math.tan(Math.PI / 3), 12)
    const small = withFrameShadows(computeBounce(input({ surfaces: [], occluders: [], frames: [frame(1)] })).sources, 1).spots[0]!
    expect([small.widthM, small.heightM]).toEqual([1, 1])
    const large = withFrameShadows(computeBounce(input({ surfaces: [], occluders: [], frames: [frame(3.6)] })).sources, 1).spots[0]!
    expect([large.widthM, large.heightM]).toEqual([3.6, 3.6])
    // A 12 x 4 ft frame is a strip: its shadow is soft along its width, three times less across it. Its spot stands where the larger side
    // meets the cone.
    const wide: Diffuser = { ...frame(), width: 3.66, height: 1.22 }
    const strip = withFrameShadows(computeBounce(input({ surfaces: [], occluders: [], frames: [wide] })).sources, 1).spots[0]!
    expect([strip.widthM, strip.heightM]).toEqual([3.66, 1.22])
    expect(strip.faceOffsetM).toBeCloseTo(3.66 / 2 / Math.tan(Math.PI / 3), 12)
    expect('shadowRadius' in spot).toBe(false)
    expect('sourceSizeM' in spot).toBe(false)
  })
  it('gives spots to frame sources only, at most the tier’s number, the strongest first; bounce sources are left as they are', () => {
    const r = computeBounce(input({ frames: [frame()] }))
    const { sources, spots } = withFrameShadows(r.sources, 2)
    expect(spots).toHaveLength(1)
    expect(sources.find((s) => s.kind === 'bounce')).toEqual(r.sources.find((s) => s.kind === 'bounce'))
    expect(withFrameShadows(r.sources, 0).spots).toEqual([])
  })
})

describe('a soft-boxed lamp (light modifiers: the bounce pass reads the box through emitterOf)', () => {
  /** A monolight of 20 000 lm in `box` at (0, 1, 2), aimed along -Z. */
  const boxed = (box: Partial<Softbox> = {}): BounceLight => ({ ...spot(1000), id: 'box', lightType: 'mono', intensity: 20000, coneDeg: 55, penumbra: 0.4, modifier: { ...SOFTBOX_DEFAULTS, ...box } })
  const frame = (centre: { x: number; y: number; z: number }, w: number, h: number): Diffuser => ({ id: 'f', nodeId: 'f', transmission: 0.5, centre, normal: Z, xAxis: X, width: w, height: h })

  it('a soft-boxed lamp is a source of its light out', () => {
    expect(lumensOf(boxed())).toBeCloseTo(20000 * softboxOutputFactor(SOFTBOX_DEFAULTS), 9)
    expect(lumensOf(boxed({ grid: true }))).toBeCloseTo(20000 * softboxOutputFactor({ ...SOFTBOX_DEFAULTS, grid: true }), 9)
    // A box turned off leaves the lamp bare: all its lumens.
    expect(lumensOf(boxed({ enabled: false }))).toBe(20000)
  })

  it('lights a wall from its face: luminance x area x the cosine over the distance squared', () => {
    const light = boxed()
    const e = emitterOf(light) as AreaEmitter
    const at = { x: 0, y: 1, z: 0 }
    expect(illuminanceAt(light, at, Z).lux).toBeCloseTo((e.nits * e.widthM * e.heightM) / 4, 6)
  })

  it('frames cover a gridded box by its profile', () => {
    // A small frame 1 m away, 40 degrees off the axis of a 20 degree grid (cut-off 10 degrees, soft to 14): no share.
    const t = Math.tan((40 * Math.PI) / 180)
    const off = frame({ x: t, y: 1, z: 1 }, 0.2, 0.2)
    expect(frameCoverage(boxed({ grid: true, gridDeg: 20 }), off)).toBe(0)
    // Without the grid the same frame takes a share of the box's Lambertian light.
    expect(frameCoverage(boxed(), off)).toBeGreaterThan(0)
    // A frame over the grid's whole beam takes all of it; the bare box spreads wider, so less of it.
    const big = frame({ x: 0, y: 1, z: 1 }, 1, 1)
    expect(frameCoverage(boxed({ grid: true, gridDeg: 20 }), big)).toBeCloseTo(1, 2)
    expect(frameCoverage(boxed(), big)).toBeLessThan(0.5)
  })

  it('conserves energy through a frame: what it passes on is what the box loses, times the transmission', () => {
    const big = frame({ x: 0, y: 1, z: 1 }, 2, 2)
    for (const light of [boxed(), boxed({ grid: true, gridDeg: 30 })]) {
      const { sources, keep } = computeBounce(input({ lights: [light], surfaces: [], occluders: [], frames: [big] }))
      const s = sources.find((x) => x.kind === 'frame')!
      const passed = Math.PI * s.luminance * 4
      const lost = (1 - keep.box!) * lumensOf(light)
      expect(Math.abs(passed / (0.5 * lost) - 1)).toBeLessThan(0.02)
    }
  })
})
