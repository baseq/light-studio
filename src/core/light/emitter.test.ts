import { describe, expect, it } from 'vitest';
import { createLight } from '../schema/factory';
import type { LightNode } from '../schema/types';
import { areaIntensityToward, areaLuxOnAxis, emitterOf, type AreaEmitter } from './emitter';
import { softboxFace, softboxOnAxisNits, softboxOutputFactor, softboxProfile, SOFTBOX_DEFAULTS, type Softbox } from './modifiers/softbox';
import { pointCandela, softboxNits, spotCandela } from './photometry';
import { MONO_DEFAULTS } from './presets';

const boxed = (box: Partial<Softbox> = {}): LightNode => ({ ...createLight('mono', 'M'), ...MONO_DEFAULTS, intensity: 20000, modifier: { ...SOFTBOX_DEFAULTS, ...box } });

describe('emitterOf (one emitter description for every consumer)', () => {
  it('a bare monolight is a spot of its cone', () => {
    expect(emitterOf({ ...createLight('mono', 'M'), ...MONO_DEFAULTS })).toMatchObject({ kind: 'spot', coneDeg: 55 });
  });
  it('a spot is a spot of its on-axis candela', () => {
    const l = { ...createLight('spot', 'S'), intensity: 5000, coneDeg: 30, penumbra: 0.2 };
    expect(emitterOf(l)).toEqual({ kind: 'spot', candela: spotCandela(5000, 30, 0.2), coneDeg: 30, penumbra: 0.2 });
  });
  it('a bulb is a point of its candela; a sun is its lux', () => {
    expect(emitterOf({ ...createLight('point', 'P'), intensity: 800 })).toEqual({ kind: 'point', candela: pointCandela(800) });
    expect(emitterOf({ ...createLight('sun', 'S'), intensity: 100000 })).toEqual({ kind: 'sun', lux: 100000 });
  });
  it('a turned-off box leaves the lamp bare', () => {
    expect(emitterOf(boxed({ enabled: false }))).toMatchObject({ kind: 'spot', coneDeg: 55 });
  });
  it("a soft-boxed lamp is an area of the face with the box's light out", () => {
    const l = { ...createLight('mono', 'M'), intensity: 20000, modifier: SOFTBOX_DEFAULTS };
    const e = emitterOf(l) as AreaEmitter;
    expect(e.kind).toBe('area');
    expect(e.widthM * e.heightM).toBeCloseTo(1.08, 9);
    expect(Math.PI * e.nits * e.widthM * e.heightM).toBeCloseTo(20000 * softboxOutputFactor(SOFTBOX_DEFAULTS), 6);
    expect(e.box).toEqual(SOFTBOX_DEFAULTS);
    expect(e.sourceSizeM).toBe(Math.max(e.widthM, e.heightM));
  });
  it('a soft-boxed spot is an area too', () => {
    expect(emitterOf({ ...createLight('spot', 'S'), modifier: SOFTBOX_DEFAULTS }).kind).toBe('area');
  });
  it('the face is the box’s effective face, rolled, with its on-axis luminance (a narrowed parabolic is brighter on its axis)', () => {
    const box = { ...SOFTBOX_DEFAULTS, shape: 'parabolic' as const, frontDiffusion: false, rollDeg: 30 };
    const e = emitterOf(boxed(box)) as AreaEmitter;
    const face = softboxFace(box);
    expect(e).toMatchObject({ widthM: face.widthM, heightM: face.heightM, rollRad: face.rollRad });
    expect(e.nits).toBe(softboxOnAxisNits(20000, box));
    expect(e.nits).toBeGreaterThan((20000 * softboxOutputFactor(box)) / (Math.PI * face.widthM * face.heightM));
  });
  it('a grid keeps the on-axis luminance', () => {
    const base = emitterOf(boxed()) as AreaEmitter;
    const gridded = emitterOf(boxed({ grid: true })) as AreaEmitter;
    expect(gridded.nits).toBeCloseTo(base.nits, 9);
  });
  it('a panel is an area of its width and height', () => {
    const e = emitterOf({ ...createLight('panel', 'P'), intensity: 3000, width: 0.3, height: 0.6 });
    expect(e).toEqual({ kind: 'area', widthM: 0.3, heightM: 0.6, rollRad: 0, nits: softboxNits(3000, 0.3, 0.6), box: null, sourceSizeM: 0.6 });
  });
});

describe('areaLuxOnAxis and areaIntensityToward', () => {
  it('a 2 x 2 m face 1 m away gives 1.741 x its luminance on its axis', () => {
    const e = emitterOf({ ...createLight('panel', 'P'), intensity: 1000, width: 2, height: 2 }) as AreaEmitter;
    expect(areaLuxOnAxis(e, 1) / e.nits).toBeCloseTo(1.7409, 3);
  });
  it('far away it tends to the point formula', () => {
    const e = emitterOf({ ...createLight('panel', 'P'), intensity: 1000, width: 0.5, height: 0.5 }) as AreaEmitter;
    expect(areaLuxOnAxis(e, 50) / ((e.nits * 0.25) / 2500)).toBeCloseTo(1, 4);
  });
  it('a panel is Lambertian; a box follows its profile', () => {
    const panel = emitterOf({ ...createLight('panel', 'P'), intensity: 1000, width: 1, height: 1 }) as AreaEmitter;
    expect(areaIntensityToward(panel, 0.5)).toBeCloseTo(panel.nits * 0.5, 9);
    expect(areaIntensityToward(panel, -0.5)).toBe(0);
    const box = { ...SOFTBOX_DEFAULTS, grid: true, gridDeg: 20 as const };
    const e = emitterOf(boxed(box)) as AreaEmitter;
    const c = Math.cos((30 * Math.PI) / 180);
    expect(areaIntensityToward(e, c)).toBeCloseTo(e.nits * e.widthM * e.heightM * softboxProfile(c, box), 9);
    expect(areaIntensityToward(e, 1)).toBeCloseTo(e.nits * e.widthM * e.heightM, 9);
  });
});
