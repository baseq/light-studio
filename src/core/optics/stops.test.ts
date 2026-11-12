import { describe, it, expect } from "vitest";
import { exactFNumber, exactIso, F_NUMBER_STOPS, ISO_STOPS, stepStop } from "./stops";

/** The exact third-stop value nearest `mark`, found over the exponents that matter. */
const nearest = (exact: (n: number) => number, mark: number): number => {
  let best = exact(-30);
  for (let n = -30; n <= 60; n++) if (Math.abs(exact(n) - mark) < Math.abs(best - mark)) best = exact(n);
  return best;
};

describe("third-stop series", () => {
  it("the marked f-numbers are those of the specification, widest first", () => {
    expect([...F_NUMBER_STOPS]).toEqual([0.95, 1, 1.1, 1.2, 1.4, 1.6, 1.8, 2, 2.2, 2.5, 2.8, 3.2, 3.5, 4, 4.5, 5, 5.6, 6.3, 7.1, 8, 9, 10, 11, 13, 14, 16, 18, 20, 22, 25, 29, 32]);
  });
  it("each f-number is within 4% of its exact sqrt(2)^(n/3) value: 0.95 (the schema's limit) and the conventional 1.2 (4.8% from 1.26) are the two marks outside, within 5%", () => {
    for (const mark of F_NUMBER_STOPS) {
      const exact = nearest(exactFNumber, mark);
      const limit = mark === 0.95 || mark === 1.2 ? 0.0501 : 0.04;
      expect(Math.abs(mark - exact) / exact).toBeLessThan(limit);
    }
  });
  it("the f-numbers cover consecutive thirds of a stop: each is about one third-stop above the last (the marks are rounded, so within 8%)", () => {
    for (let i = 2; i < F_NUMBER_STOPS.length; i++) {
      const ratio = (F_NUMBER_STOPS[i] as number) / (F_NUMBER_STOPS[i - 1] as number);
      expect(ratio).toBeGreaterThan(Math.SQRT2 ** (1 / 3) * 0.92);
      expect(ratio).toBeLessThan(Math.SQRT2 ** (1 / 3) * 1.08);
    }
  });
  it("the ISO values are those of the specification and each is within 4% of 100 * 2^(n/3)", () => {
    expect([...ISO_STOPS]).toEqual([50, 64, 80, 100, 125, 160, 200, 250, 320, 400, 500, 640, 800, 1000, 1250, 1600, 2000, 2500, 3200, 4000, 5000, 6400, 8000, 10000, 12800, 16000, 20000, 25600]);
    for (const mark of ISO_STOPS) expect(Math.abs(mark - nearest(exactIso, mark)) / mark).toBeLessThan(0.04);
  });
  it("the exact series: f/1 and ISO 100 at n = 0, f/2 and ISO 200 at n = 3 and 6", () => {
    expect(exactFNumber(0)).toBe(1);
    expect(exactFNumber(2)).toBeCloseTo(2 ** (1 / 3), 12);
    expect(exactFNumber(6)).toBeCloseTo(2, 12);
    expect(exactIso(0)).toBe(100);
    expect(exactIso(3)).toBeCloseTo(200, 9);
  });
  it("stepStop moves to the next mark, from a mark or from a value between marks, and stays at the ends", () => {
    expect(stepStop(F_NUMBER_STOPS, 2.8, 1)).toBe(3.2);
    expect(stepStop(F_NUMBER_STOPS, 2.8, -1)).toBe(2.5);
    expect(stepStop(F_NUMBER_STOPS, 3, 1)).toBe(3.2);
    expect(stepStop(F_NUMBER_STOPS, 3, -1)).toBe(2.8);
    expect(stepStop(F_NUMBER_STOPS, 32, 1)).toBe(32);
    expect(stepStop(F_NUMBER_STOPS, 0.95, -1)).toBe(0.95);
    expect(stepStop(ISO_STOPS, 800, 1)).toBe(1000);
    expect(stepStop(ISO_STOPS, 90, -1)).toBe(80);
    expect(stepStop(ISO_STOPS, 25600, 1)).toBe(25600);
    expect(stepStop(ISO_STOPS, 50, -1)).toBe(50);
  });
});
