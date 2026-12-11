import { describe, expect, it } from 'vitest';
import { cameraEv100 } from '../optics/exposure';
import type { BounceLight } from './bounce';
import { gelOutputFactor } from './gels';
import { softboxNits } from './photometry';
import { fNumberFor, fStopLabel, METER_C, meterLux, stopsLabel } from './meter';

const light = (over: Partial<BounceLight> = {}): BounceLight => ({
  id: 'l', lightType: 'point', position: { x: 0, y: 2, z: 0 }, direction: { x: 0, y: -1, z: 0 }, intensity: 1000, colorKelvin: 5600, gel: { kind: 'none' },
  coneDeg: 40, penumbra: 0.2, width: 1, height: 1, ...over,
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
  it('a monolight meters as a spot of its reflector (until its modifier is modelled)', () => {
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
