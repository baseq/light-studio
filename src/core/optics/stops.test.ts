import { describe, it, expect } from "vitest";
import { exactFNumber, exactIso, F_NUMBER_STOPS, ISO_STOPS, stepStop } from "./stops";

describe("third-stop series", () => {
  it("the marked f-numbers are those of the specification, widest first", () => {
    expect([...F_NUMBER_STOPS]).toEqual([0.95, 1, 1.1, 1.2, 1.4, 1.6, 1.8, 2, 2.2, 2.5, 2.8, 3.2, 3.5, 4, 4.5, 5, 5.6, 6.3, 7.1, 8, 9, 10, 11, 13, 14, 16, 18, 20, 22, 25, 29, 32]);
  });
  it("f/0.95 is the off-series endpoint, a sixth of a stop under f/1: 1 / 0.95 is within 1% of 2^(1/12)", () => {
    expect(F_NUMBER_STOPS[0]).toBe(0.95);
    expect(Math.abs(1 / 0.95 - 2 ** (1 / 12)) / 2 ** (1 / 12)).toBeLessThan(0.01);
  });
  it("from f/1 on, mark i is within 4% of its own exact third-stop value sqrt(2)^((i - 1) / 3); the conventional 1.2 (4.8% under 1.26) is the one exception, within 5%", () => {
    expect(F_NUMBER_STOPS[1]).toBe(1);
    for (let i = 1; i < F_NUMBER_STOPS.length; i++) {
      const mark = F_NUMBER_STOPS[i] as number;
      const exact = exactFNumber(i - 1);
      expect(Math.abs(mark - exact) / exact).toBeLessThan(mark === 1.2 ? 0.05 : 0.04);
    }
  });
  it("consecutive marks are about a third of a stop apart (within 8%), and the 0.95 -> 1 step is about a sixth (within 1%)", () => {
    expect((F_NUMBER_STOPS[1] as number) / (F_NUMBER_STOPS[0] as number) / 2 ** (1 / 12)).toBeGreaterThan(0.99);
    expect((F_NUMBER_STOPS[1] as number) / (F_NUMBER_STOPS[0] as number) / 2 ** (1 / 12)).toBeLessThan(1.01);
    for (let i = 2; i < F_NUMBER_STOPS.length; i++) {
      const ratio = (F_NUMBER_STOPS[i] as number) / (F_NUMBER_STOPS[i - 1] as number);
      expect(ratio).toBeGreaterThan(Math.SQRT2 ** (1 / 3) * 0.92);
      expect(ratio).toBeLessThan(Math.SQRT2 ** (1 / 3) * 1.08);
    }
  });
  it("the ISO values are those of the specification and each is within 4% of 100 * 2^(n/3)", () => {
    expect([...ISO_STOPS]).toEqual([50, 64, 80, 100, 125, 160, 200, 250, 320, 400, 500, 640, 800, 1000, 1250, 1600, 2000, 2500, 3200, 4000, 5000, 6400, 8000, 10000, 12800, 16000, 20000, 25600]);
    // mark i is the exact value i - 3 thirds of a stop from ISO 100
    ISO_STOPS.forEach((mark, i) => expect(Math.abs(mark - exactIso(i - 3)) / mark).toBeLessThan(0.04));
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
