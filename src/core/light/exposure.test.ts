import { describe, it, expect } from "vitest";
import { evForAverageLuminance, exposureFromEv } from "./exposure";

describe("exposure", () => {
  it("follows the EV definition", () => {
    expect(exposureFromEv(0)).toBeCloseTo(1 / 1.2, 9);
    expect(exposureFromEv(1)).toBeCloseTo(exposureFromEv(0) / 2, 9);
  });
  it("auto exposure lands the average on 18% grey", () => {
    for (const L of [0.5, 40, 5000])
      expect(L * exposureFromEv(evForAverageLuminance(L))).toBeCloseTo(0.18, 6);
  });
  it("clamps to the allowed range", () => {
    expect(evForAverageLuminance(0)).toBe(-6);
    expect(evForAverageLuminance(1e12)).toBe(20);
  });
  it("stays finite for invalid input", () => {
    expect(evForAverageLuminance(-3)).toBe(-6);
    expect(evForAverageLuminance(NaN)).toBe(-6);
    expect(evForAverageLuminance(Infinity)).toBe(20);
    expect(Number.isFinite(exposureFromEv(NaN))).toBe(true);
    expect(Number.isFinite(exposureFromEv(Infinity))).toBe(true);
    expect(Number.isFinite(exposureFromEv(-Infinity))).toBe(true);
    expect(exposureFromEv(1000)).toBe(exposureFromEv(20));
    expect(exposureFromEv(-1000)).toBe(exposureFromEv(-6));
  });
});
