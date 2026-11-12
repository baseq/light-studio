import { describe, it, expect } from "vitest";
import { FALSE_COLOUR_BANDS, SIGNAL_LUMA_WEIGHTS, displaySignalPercent, falseColourOf } from "./falseColour";

const expected = [
  ["purple", 0, 2.5],
  ["blue", 2.5, 4],
  ["green", 38, 42],
  ["pink", 52, 56],
  ["yellow", 97, 99],
  ["red", 99, 100],
] as const;

describe("false colour", () => {
  it("the table holds the six bands in order", () => {
    expect(FALSE_COLOUR_BANDS.map((b) => [b.name, b.from, b.to])).toEqual(expected.map((e) => [...e]));
  });
  it("the six colours are distinct, valid sRGB", () => {
    const keys = new Set(FALSE_COLOUR_BANDS.map((b) => b.rgb.join(",")));
    expect(keys.size).toBe(6);
    for (const b of FALSE_COLOUR_BANDS) for (const c of b.rgb) expect(c >= 0 && c <= 1).toBe(true);
  });
  it("each band returns its colour at its start, centre and just below its end", () => {
    for (const b of FALSE_COLOUR_BANDS) {
      expect(falseColourOf(b.from)).toEqual(b.rgb);
      expect(falseColourOf((b.from + b.to) / 2)).toEqual(b.rgb);
      expect(falseColourOf(b.to - 1e-9)).toEqual(b.rgb);
    }
  });
  it("bands are [from, to): the shared edges belong to the upper band, 100 belongs to red", () => {
    expect(falseColourOf(2.5)).toEqual(FALSE_COLOUR_BANDS[1]!.rgb);
    expect(falseColourOf(99)).toEqual(FALSE_COLOUR_BANDS[5]!.rgb);
    expect(falseColourOf(100)).toEqual(FALSE_COLOUR_BANDS[5]!.rgb);
  });
  it("null between bands and outside 0..100", () => {
    for (const v of [4, 20, 37.99, 42, 50, 51.99, 56, 80, 96.99, -0.1, 100.1, NaN]) expect(falseColourOf(v)).toBeNull();
  });
  it("the shared table cannot be changed by a caller", () => {
    expect(Object.isFrozen(FALSE_COLOUR_BANDS)).toBe(true);
    for (const b of FALSE_COLOUR_BANDS) {
      expect(Object.isFrozen(b)).toBe(true);
      expect(Object.isFrozen(b.rgb)).toBe(true);
    }
    const c = falseColourOf(40) as unknown as number[]; // green band, 40
    expect(() => { c[0] = 9; }).toThrow();
    expect(falseColourOf(40)).toEqual([0.1, 0.8, 0.2]);
  });
});

describe("display signal", () => {
  it("Rec. 709 luma weights on the display-encoded R'G'B', summing to 1", () => {
    expect([...SIGNAL_LUMA_WEIGHTS]).toEqual([0.2126, 0.7152, 0.0722]);
    expect(SIGNAL_LUMA_WEIGHTS.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 12);
  });
  it("is the luma of the encoded value in percent of full scale: grey reads its own level, black 0, white 100", () => {
    expect(displaySignalPercent(0, 0, 0)).toBe(0);
    expect(displaySignalPercent(1, 1, 1)).toBeCloseTo(100, 10);
    expect(displaySignalPercent(0.4, 0.4, 0.4)).toBeCloseTo(40, 10);
    expect(displaySignalPercent(1, 0, 0)).toBeCloseTo(21.26, 10);
    expect(displaySignalPercent(0, 1, 0)).toBeCloseTo(71.52, 10);
    expect(displaySignalPercent(0, 0, 1)).toBeCloseTo(7.22, 10);
  });
  it("holds encoded values to 0..1 (a signal is never outside 0..100)", () => {
    expect(displaySignalPercent(2, 2, 2)).toBeCloseTo(100, 10);
    expect(displaySignalPercent(-1, -1, -1)).toBe(0);
  });
});
