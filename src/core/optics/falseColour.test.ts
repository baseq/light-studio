import { describe, it, expect } from "vitest";
import { FALSE_COLOUR_BANDS, MID_GREY_EXPOSED, SIGNAL_LUMA_WEIGHTS, bandStopsText, falseColourOf, rec709Oetf, stopsFromGrey, videoSignalPercent } from "./falseColour";

const expected = [
  ["purple", 0, 2.5],
  ["blue", 2.5, 4],
  ["green", 38, 42],
  ["pink", 52, 56],
  ["yellow", 90, 99],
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
    for (const v of [4, 20, 37.99, 42, 50, 51.99, 56, 80, 89.99, -0.1, 100.1, NaN]) expect(falseColourOf(v)).toBeNull();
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

describe("Rec. 709 video signal", () => {
  it("the BT.709 OETF: linear below 0.018, the power law above, pinned", () => {
    expect(rec709Oetf(0)).toBe(0);
    expect(rec709Oetf(0.01)).toBeCloseTo(0.045, 12);
    expect(rec709Oetf(0.018)).toBeCloseTo(1.099 * 0.018 ** 0.45 - 0.099, 12);
    expect(rec709Oetf(0.18)).toBeCloseTo(0.409008, 6);
    expect(rec709Oetf(1)).toBeCloseTo(1, 12);
    expect(rec709Oetf(-1)).toBe(0);
  });
  it("a neutral exposed value as a signal: 0.18 is 40.90%, 0.36 is 59.50%, 0.018 is 8.12%, 1 is 100%, 0 is 0; clamped to 0..100", () => {
    expect(videoSignalPercent(0.18, 0.18, 0.18)).toBeCloseTo(40.9008, 3);
    expect(videoSignalPercent(0.36, 0.36, 0.36)).toBeCloseTo(59.4959, 3);
    expect(videoSignalPercent(0.018, 0.018, 0.018)).toBeCloseTo(8.1248, 3);
    expect(videoSignalPercent(1, 1, 1)).toBeCloseTo(100, 10);
    expect(videoSignalPercent(0, 0, 0)).toBe(0);
    expect(videoSignalPercent(4, 4, 4)).toBe(100);
  });
  it("Rec. 709 luma weights on the OETF of each channel", () => {
    expect([...SIGNAL_LUMA_WEIGHTS]).toEqual([0.2126, 0.7152, 0.0722]);
    expect(SIGNAL_LUMA_WEIGHTS.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 12);
    expect(videoSignalPercent(1, 0, 0)).toBeCloseTo(21.26, 10);
    expect(videoSignalPercent(0, 1, 0)).toBeCloseTo(71.52, 10);
    expect(videoSignalPercent(0, 0, 1)).toBeCloseTo(7.22, 10);
    expect(videoSignalPercent(0.18, 0, 0)).toBeCloseTo(0.2126 * 40.9008, 2);
  });
  it("signal to stops from 18% grey (neutral): the inverse of the signal, pinned at the band edges", () => {
    expect(stopsFromGrey(videoSignalPercent(0.18, 0.18, 0.18))).toBeCloseTo(0, 10);
    expect(stopsFromGrey(videoSignalPercent(0.72, 0.72, 0.72))).toBeCloseTo(2, 10);
    expect(stopsFromGrey(videoSignalPercent(0.0045, 0.0045, 0.0045))).toBeCloseTo(Math.log2(0.0045 / 0.18), 10);
    expect(stopsFromGrey(2.5)).toBeCloseTo(-5.018, 3);
    expect(stopsFromGrey(4)).toBeCloseTo(-4.34, 3);
    expect(stopsFromGrey(38)).toBeCloseTo(-0.188, 3);
    expect(stopsFromGrey(42)).toBeCloseTo(0.069, 3);
    expect(stopsFromGrey(52)).toBeCloseTo(0.634, 3);
    expect(stopsFromGrey(56)).toBeCloseTo(0.834, 3);
    expect(stopsFromGrey(90)).toBeCloseTo(2.168, 3);
    expect(stopsFromGrey(99)).toBeCloseTo(2.445, 3);
    expect(stopsFromGrey(100)).toBeCloseTo(Math.log2(1 / 0.18), 10);
    expect(stopsFromGrey(0)).toBe(-Infinity);
  });
  it("18% grey reads green", () => {
    expect(falseColourOf(videoSignalPercent(0.18, 0.18, 0.18))).toEqual(FALSE_COLOUR_BANDS[2]!.rgb);
  });
});

describe("band stop ranges for the legend", () => {
  it("each band's range in stops from 18% grey, one decimal, signed with a true minus; the first open below, the last open above", () => {
    expect(FALSE_COLOUR_BANDS.map((_, i) => bandStopsText(i))).toEqual([
      "below −5.0 stops",
      "−5.0 to −4.3 stops",
      "−0.2 to +0.1 stops",
      "+0.6 to +0.8 stops",
      "+2.2 to +2.4 stops",
      "above +2.4 stops",
    ]);
  });
  it("the signal 18% grey gives, rounded, for the help text", () => {
    expect(Math.round(videoSignalPercent(MID_GREY_EXPOSED, MID_GREY_EXPOSED, MID_GREY_EXPOSED))).toBe(41);
  });
});
