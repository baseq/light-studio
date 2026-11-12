import { describe, it, expect } from "vitest";
import { kelvinToLightRgb, kelvinToLinearRgb, kelvinToXy } from "./kelvin";

describe("kelvinToLinearRgb", () => {
  it("normalises the largest channel to 1 and stays in range", () => {
    for (const k of [2000, 3200, 4300, 5600, 6500, 10000]) {
      const c = kelvinToLinearRgb(k);
      expect(Math.max(c.r, c.g, c.b)).toBeCloseTo(1, 6);
      for (const v of [c.r, c.g, c.b]) {
        expect(v).toBeGreaterThanOrEqual(0);
        expect(v).toBeLessThanOrEqual(1);
      }
    }
  });
  it("is warm below 5000 K and cool above 8000 K", () => {
    const warm = kelvinToLinearRgb(3200);
    expect(warm.r).toBe(1);
    expect(warm.r).toBeGreaterThan(warm.g);
    expect(warm.g).toBeGreaterThan(warm.b);
    const cool = kelvinToLinearRgb(9000);
    expect(cool.b).toBe(1);
    expect(cool.b).toBeGreaterThan(cool.r);
  });
  it("gets bluer as temperature rises", () => {
    const ratio = (k: number) => {
      const c = kelvinToLinearRgb(k);
      return c.b / c.r;
    };
    const ks = [2000, 2500, 3200, 4300, 5600, 6500, 8000, 10000];
    for (let i = 1; i < ks.length; i++)
      expect(ratio(ks[i]!)).toBeGreaterThan(ratio(ks[i - 1]!));
  });
  it("clamps out-of-range input", () => {
    expect(kelvinToLinearRgb(500)).toEqual(kelvinToLinearRgb(2000));
    expect(kelvinToLinearRgb(50000)).toEqual(kelvinToLinearRgb(10000));
    expect(kelvinToLinearRgb(-1)).toEqual(kelvinToLinearRgb(2000));
    expect(kelvinToLinearRgb(Infinity)).toEqual(kelvinToLinearRgb(10000));
  });
  it("returns a finite neutral-ish colour for NaN", () => {
    const c = kelvinToLinearRgb(NaN);
    expect(Number.isFinite(c.r + c.g + c.b)).toBe(true);
    expect(Math.max(c.r, c.g, c.b)).toBeCloseTo(1, 6);
  });
  it("is finite, in range and normalised across the whole range, including the segment joins", () => {
    for (let k = 2000; k <= 10000; k += 25) {
      const c = kelvinToLinearRgb(k);
      expect(Math.max(c.r, c.g, c.b)).toBeCloseTo(1, 6);
      for (const v of [c.r, c.g, c.b]) {
        expect(Number.isFinite(v)).toBe(true);
        expect(v).toBeGreaterThanOrEqual(0);
      }
    }
  });
  it("is continuous across the 2222 K and 4000 K segment joins", () => {
    for (const k of [2222, 4000]) {
      const a = kelvinToXy(k - 0.001);
      const b = kelvinToXy(k + 0.001);
      expect(Math.abs(a.x - b.x)).toBeLessThan(2e-4);
      expect(Math.abs(a.y - b.y)).toBeLessThan(2e-4);
    }
  });
  it("matches the chromaticity of the source formula at 6500 K", () => {
    const { x, y } = kelvinToXy(6500);
    expect(x).toBeCloseTo(0.3135, 3);
    expect(y).toBeCloseTo(0.3237, 3);
  });
  it("is near white at 6500 K (the black-body locus passes close to, not exactly through, D65)", () => {
    const c = kelvinToLinearRgb(6500);
    expect(c.r).toBeGreaterThan(0.9);
    expect(c.g).toBeGreaterThan(0.9);
    expect(c.b).toBeGreaterThan(0.9);
  });
  it("pins the 1667-4000 K x_c cubic and the y_c cubics numerically", () => {
    const warm = kelvinToXy(3200); // x_c low segment, y_c 2222-4000 K segment
    expect(warm.x).toBeCloseTo(0.4232, 4);
    expect(warm.y).toBeCloseTo(0.3991, 4);
    const tungsten = kelvinToXy(2000); // x_c low segment, y_c 1667-2222 K segment
    expect(tungsten.x).toBeCloseTo(0.5269, 4);
    expect(tungsten.y).toBeCloseTo(0.4133, 4);
  });
  it("pins the linear sRGB conversion numerically", () => {
    const expected: Array<[number, number, number, number]> = [
      [3200, 1, 0.5168, 0.1943],
      [6500, 1, 0.944, 0.993],
      [10000, 0.6099, 0.6951, 1],
    ];
    for (const [k, r, g, b] of expected) {
      const c = kelvinToLinearRgb(k);
      expect(c.r, `${k} K r`).toBeCloseTo(r, 3);
      expect(c.g, `${k} K g`).toBeCloseTo(g, 3);
      expect(c.b, `${k} K b`).toBeCloseTo(b, 3);
    }
  });
});

describe("kelvinToLightRgb", () => {
  const Y = (c: { r: number; g: number; b: number }) => 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
  it("has a Rec. 709 luminance of exactly 1, so a light's lux or lumens are its photometric output", () => {
    for (const k of [2000, 2700, 3200, 5600, 6500, 10000])
      expect(Math.abs(Y(kelvinToLightRgb(k)) - 1)).toBeLessThan(1e-9);
  });
  it("has the same chromaticity (channel ratios) as the max-normalised colour", () => {
    for (const k of [2000, 2700, 3200, 5600, 6500, 10000]) {
      const a = kelvinToLinearRgb(k);
      const b = kelvinToLightRgb(k);
      expect(b.g / b.r).toBeCloseTo(a.g / a.r, 9);
      expect(b.b / b.r).toBeCloseTo(a.b / a.r, 9);
    }
  });
  it("is the max-normalised colour divided by its luminance (3200 K pinned)", () => {
    const a = kelvinToLinearRgb(3200);
    const y = Y(a);
    const b = kelvinToLightRgb(3200);
    expect(b.r).toBeCloseTo(a.r / y, 9);
    expect(b.g).toBeCloseTo(a.g / y, 9);
    expect(b.b).toBeCloseTo(a.b / y, 9);
    expect(b.r).toBeCloseTo(PIN.r, 3);
    expect(b.g).toBeCloseTo(PIN.g, 3);
    expect(b.b).toBeCloseTo(PIN.b, 3);
  });
  it("may exceed 1 in a channel and stays finite for bad input", () => {
    expect(kelvinToLightRgb(2000).r).toBeGreaterThan(1);
    const c = kelvinToLightRgb(NaN);
    expect(Number.isFinite(c.r + c.g + c.b)).toBe(true);
  });
});
const PIN = { r: 1.677, g: 0.867, b: 0.326 };
