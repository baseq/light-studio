import { describe, it, expect } from "vitest";
import { EXPOSURE_CONSTANT, MAX_EV, MIN_EV, evForAverageLuminance, exposureFromEv } from "./exposure";

describe("exposure", () => {
  it("uses the handheld-meter constant 0.694", () => {
    expect(EXPOSURE_CONSTANT).toBe(0.694);
  });
  it("follows the EV definition: 1 / (0.694 * 2^EV)", () => {
    expect(exposureFromEv(0)).toBeCloseTo(1 / 0.694, 9);
    expect(exposureFromEv(8)).toBeCloseTo(1 / (0.694 * 256), 12);
    expect(exposureFromEv(1)).toBeCloseTo(exposureFromEv(0) / 2, 9);
  });
  it("a luminance a K = 12.5 reflected-light meter reads as EV (0.125 * 2^EV nits) is rendered at 18%", () => {
    for (const ev of [0, 8, 15]) expect(0.125 * 2 ** ev * exposureFromEv(ev)).toBeCloseTo(0.18, 3);
  });
  it("auto exposure targets 18% with the same constant: log2(nits / (0.18 * 0.694))", () => {
    expect(evForAverageLuminance(0.18 * 0.694 * 2 ** 10)).toBeCloseTo(10, 12);
  });
  it("auto exposure lands the average on 18% grey", () => {
    for (const L of [0.5, 40, 5000])
      expect(L * exposureFromEv(evForAverageLuminance(L))).toBeCloseTo(0.18, 6);
  });
  it("allows -5.2 to 20.8: M1's -6 to 20 moved with the constant (log2(1.2 / 0.694) = 0.79), to tenths", () => {
    expect([MIN_EV, MAX_EV]).toEqual([-5.2, 20.8]);
    expect(Math.abs(MIN_EV - (-6 + Math.log2(1.2 / 0.694)))).toBeLessThan(0.011);
    expect(Math.abs(MAX_EV - (20 + Math.log2(1.2 / 0.694)))).toBeLessThan(0.011);
  });
  it("clamps to the allowed range", () => {
    expect(evForAverageLuminance(0)).toBe(-5.2);
    expect(evForAverageLuminance(1e12)).toBe(20.8);
  });
  it("stays finite for invalid input", () => {
    expect(evForAverageLuminance(-3)).toBe(-5.2);
    expect(evForAverageLuminance(NaN)).toBe(-5.2);
    expect(evForAverageLuminance(Infinity)).toBe(20.8);
    expect(Number.isFinite(exposureFromEv(NaN))).toBe(true);
    expect(Number.isFinite(exposureFromEv(Infinity))).toBe(true);
    expect(Number.isFinite(exposureFromEv(-Infinity))).toBe(true);
    expect(exposureFromEv(1000)).toBe(exposureFromEv(20.8));
    expect(exposureFromEv(-1000)).toBe(exposureFromEv(-5.2));
  });
});
