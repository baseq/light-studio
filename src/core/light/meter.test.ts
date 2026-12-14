import { describe, expect, it } from 'vitest';
import { cameraEv100 } from '../optics/exposure';
import type { BounceLight } from './bounce';
import { gelOutputFactor } from './gels';
import { softboxNits } from './photometry';
import { areaIlluminanceAt, areaLuxOnAxis, emitterOf, type AreaEmitter } from './emitter';
import { SOFTBOX_DEFAULTS, type Softbox } from './modifiers/softbox';
import { V10_CONVERTED_BOX, v10BoxFactor } from '../schema/parse';
import { fNumberFor, fStopLabel, METER_C, meterLux, stopsLabel } from './meter';

const light = (over: Partial<BounceLight> = {}): BounceLight => ({
  id: 'l', lightType: 'point', position: { x: 0, y: 2, z: 0 }, direction: { x: 0, y: -1, z: 0 }, intensity: 1000, colorKelvin: 5600, gel: { kind: 'none' },
  coneDeg: 40, penumbra: 0.2, width: 1, height: 1, modifier: null, ...over,
});
const ORIGIN = { x: 0, y: 0, z: 0 };

describe('meterLux (spec rule 3: this light alone, a meter facing it, after its gel)', () => {
  it('a point light of L lumens 2 m away gives L / 4π / 4 lux', () => {
    expect(meterLux(light(), ORIGIN)).toBeCloseTo(1000 / (4 * Math.PI) / 4, 6);
  });
  it('the meter faces the light, whatever side the light is on', () => {
    expect(meterLux(light({ position: { x: 2, y: 0, z: 0 } }), ORIGIN)).toBeCloseTo(1000 / (4 * Math.PI) / 4, 6);
  });
  it('a gel cuts it by its output factor', () => {
    const gel = { kind: 'named', id: 'red' } as const;
    expect(meterLux(light({ gel }), ORIGIN)).toBeCloseTo((1000 / (4 * Math.PI) / 4) * gelOutputFactor(5600, gel), 6);
  });
  it('a sun gives its lux anywhere, after its gel', () => {
    expect(meterLux(light({ lightType: 'sun', intensity: 50000 }), { x: 9, y: 0, z: -3 })).toBeCloseTo(50000 * gelOutputFactor(5600, { kind: 'none' }), 6);
  });
  it('a bare monolight meters as a spot of its reflector', () => {
    const spot = meterLux(light({ lightType: 'spot', coneDeg: 55, penumbra: 0.4 }), ORIGIN);
    expect(spot).toBeGreaterThan(0);
    expect(meterLux(light({ lightType: 'mono', coneDeg: 55, penumbra: 0.4 }), ORIGIN)).toBe(spot);
  });
  it('a spot behind its target, or a light at it, reads 0 and never NaN', () => {
    expect(meterLux(light({ lightType: 'spot', direction: { x: 0, y: 1, z: 0 } }), ORIGIN)).toBe(0);
    expect(meterLux(light({ position: ORIGIN }), ORIGIN)).toBe(0);
  });
});

describe('fNumberFor (C = 12.5π / 0.18, agreeing with the renderer)', () => {
  it('C is the reflected constant 12.5 over 18% grey, times π', () => {
    expect(METER_C).toBeCloseTo((12.5 * Math.PI) / 0.18, 9);
  });
  it('a grey card in E lux metered at N renders at grey: the camera EV100 equals the reflected EV of its luminance', () => {
    for (const [lux, t, iso, nd] of [[860, 1 / 48, 800, 0], [20000, 1 / 50, 100, 3], [5, 1 / 24, 3200, 0]] as const) {
      const n = fNumberFor(lux, iso, t, nd)!;
      expect(cameraEv100(n, t, iso, nd)).toBeCloseTo(Math.log2(((0.18 * lux) / Math.PI) * (100 / 12.5)), 6);
    }
  });
  it('no light, or a non-finite one, gives no f-stop', () => {
    expect(fNumberFor(0, 800, 1 / 48, 0)).toBeNull();
    expect(fNumberFor(Number.NaN, 800, 1 / 48, 0)).toBeNull();
    expect(fNumberFor(Infinity, 800, 1 / 48, 0)).toBeNull();
  });
});

describe('fStopLabel (rule 4: the nearest third, named by its full stop)', () => {
  it.each([
    [1, 'f/1'], [1.4142, 'f/1.4'], [4, 'f/4'], [4 * 2 ** (1 / 6), 'f/4 ⅓'], [4 * 2 ** (2 / 6), 'f/4 ⅔'], [5.66, 'f/5.6'],
    [11.3, 'f/11'], [22.6, 'f/22'], [45.25, 'f/45'], [90.5, 'f/90'], [128, 'f/128'], [0.5, 'under f/1'], [300, 'over f/128'],
  ])('%s is %s', (n, label) => {
    expect(fStopLabel(n)).toBe(label);
  });
  it('rounds up to the next full stop', () => {
    expect(fStopLabel(4 * 2 ** (0.95 / 2))).toBe('f/5.6');
  });
});

describe('stopsLabel (rule 2: to the nearest third, with a true minus)', () => {
  it.each([
    [0, '0 stops'], [0.1, '0 stops'], [1, '+1 stop'], [-1 / 3, '−⅓ stop'], [-7 / 3, '−2⅓ stops'], [5 / 3, '+1⅔ stops'], [2, '+2 stops'], [-0.62, '−⅔ stop'],
  ])('%s is %s', (s, label) => {
    expect(stopsLabel(s)).toBe(label);
  });
});

describe('review fixes', () => {
  it('a sun below the horizon reads 0 lux (the scene is dark)', () => {
    expect(meterLux(light({ lightType: 'sun', intensity: 100000, position: { x: 0, y: -50, z: 80 } }), ORIGIN)).toBe(0);
  });
  it('a panel on its axis reads as a lit rectangle, not a point: a 2 x 2 m panel 1 m away gives 1.741 x its luminance', () => {
    const box = light({ lightType: 'panel', width: 2, height: 2, position: { x: 0, y: 1, z: 0 }, direction: { x: 0, y: -1, z: 0 } });
    expect(meterLux(box, ORIGIN) / (softboxNits(1000, 2, 2) * gelOutputFactor(5600, { kind: 'none' }))).toBeCloseTo(1.7409, 3);
  });
  it('far away, a panel tends to the point formula', () => {
    const box = light({ lightType: 'panel', width: 0.5, height: 0.5, position: { x: 0, y: 50, z: 0 }, direction: { x: 0, y: -1, z: 0 } });
    expect(meterLux(box, ORIGIN) / ((softboxNits(1000, 0.5, 0.5) * 0.25) / 2500)).toBeCloseTo(1, 4);
  });
});

describe('a soft-boxed lamp (light modifiers: the meter reads the box through emitterOf)', () => {
  /** A monolight of 20 000 lm in `box`, 1.5 m above the origin, aimed straight down. */
  const boxed = (box: Partial<Softbox> = {}, over: Partial<BounceLight> = {}) =>
    light({ lightType: 'mono', intensity: 20000, coneDeg: 55, penumbra: 0.4, position: { x: 0, y: 1.5, z: 0 }, modifier: { ...SOFTBOX_DEFAULTS, ...box }, ...over });
  const NONE = gelOutputFactor(5600, { kind: 'none' });

  it('a soft-boxed lamp meters its face across its cells: on axis, a bare box reads the four-quarter closed form within 1%', () => {
    for (const d of [0.5, 1.5, 5]) {
      const l = boxed({}, { position: { x: 0, y: d, z: 0 } });
      expect(Math.abs(meterLux(l, ORIGIN) / (areaLuxOnAxis(emitterOf(l) as AreaEmitter, d) * NONE) - 1)).toBeLessThan(0.01);
    }
  });
  it('a turned-off box meters the bare lamp', () => {
    expect(meterLux(boxed({ enabled: false }), ORIGIN)).toBe(meterLux(boxed({}, { modifier: null }), ORIGIN));
  });
  it('a converted v9 soft box meters within 0.1 stop of v9', () => {
    for (const [wCm, hCm, at] of [[90, 120, 1.5], [60, 60, 0.8], [150, 200, 3]] as const) {
      const lumens = 5000;
      const v9 = light({ lightType: 'panel', intensity: lumens, width: wCm / 100, height: hCm / 100, position: { x: 0, y: at, z: 0 } });
      const v10 = light({ lightType: 'mono', intensity: lumens / v10BoxFactor(wCm, hCm), position: { x: 0, y: at, z: 0 }, modifier: { ...V10_CONVERTED_BOX, widthCm: wCm, heightCm: hCm } });
      expect(Math.abs(Math.log2(meterLux(v10, ORIGIN) / meterLux(v9, ORIGIN)))).toBeLessThan(0.1);
      // Off its axis, the same light as the v9 panel's face integrated the same way. (v9 metered a panel off its axis by the point
      // formula, which reads a 1.5 x 2 m face 3 m away about 0.11 stop high at this point: an error of v9's, not of the conversion.)
      const off = { x: 1, y: 0, z: 0.5 };
      const v9Face = areaIlluminanceAt(emitterOf(v9) as AreaEmitter, v9, off) * NONE;
      expect(Math.abs(Math.log2(meterLux(v10, off) / v9Face))).toBeLessThan(0.01);
    }
  });
  it("off the grid's cut-off a gridded box meters (1 - spill) of the spill", () => {
    // 45 degrees off the axis of a 40 degree grid (cut-off 20 degrees, soft to 24): every part of the face sees the meter past 24 degrees.
    const at = { x: 1.5, y: 0, z: 0 };
    expect(meterLux(boxed({ grid: true, gridDeg: 40, spillControl: 1 }), at)).toBe(0);
    const bare = meterLux(boxed(), at);
    expect(meterLux(boxed({ grid: true, gridDeg: 40, spillControl: 0.75 }), at) / bare).toBeCloseTo(0.25, 6);
  });
  it('far away on its axis, where the whole face is inside the cut-off, a grid does not dim the box; up close a 20 degree grid reads less', () => {
    for (const [gridDeg, d] of [[40, 5], [30, 8], [20, 10]] as const) {
      const over = { position: { x: 0, y: d, z: 0 } };
      expect(Math.abs(meterLux(boxed({ grid: true, gridDeg }, over), ORIGIN) / meterLux(boxed({}, over), ORIGIN) - 1), `${gridDeg} at ${d} m`).toBeLessThan(0.02);
    }
    expect(Math.log2(meterLux(boxed(), ORIGIN) / meterLux(boxed({ grid: true, gridDeg: 20 }), ORIGIN))).toBeGreaterThan(1);
  });
  it("off its axis, a non-square box's reading turns with the lamp (its +X is the face's width axis before the box's roll)", () => {
    // A 30 x 120 cm strip 1 m above the origin, aimed down, metered 0.8 m off to the side along the world's X.
    const strip = { shape: 'strip', widthCm: 30, heightCm: 120 } as const;
    const at = { x: 0.8, y: 0, z: 0 };
    const over = (xAxis: { x: number; y: number; z: number } | undefined, rollDeg = 0) => boxed({ ...strip, rollDeg }, { position: { x: 0, y: 1, z: 0 }, xAxis });
    const narrowAcross = meterLux(over({ x: 1, y: 0, z: 0 }), at); // the 30 cm side along X
    const longAcross = meterLux(over({ x: 0, y: 0, z: 1 }), at); // the lamp rolled a quarter: the 120 cm side along X
    expect(Math.abs(Math.log2(longAcross / narrowAcross))).toBeGreaterThan(0.05);
    // Rolling the lamp a quarter reads as rolling the box a quarter.
    expect(longAcross / meterLux(over({ x: 1, y: 0, z: 0 }, 90), at)).toBeCloseTo(1, 9);
    // The reading is the face integrated with the lamp's +X as the pose's width axis.
    const l = over({ x: 0, y: 0, z: 1 });
    const e = emitterOf(l) as AreaEmitter;
    expect(longAcross).toBeCloseTo(areaIlluminanceAt(e, { position: l.position, direction: l.direction, xAxis: l.xAxis }, at) * gelOutputFactor(5600, { kind: 'none' }), 9);
  });
});
