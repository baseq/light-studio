import { describe, it, expect } from "vitest";
import { FALSE_COLOUR_BANDS, MID_GREY_EXPOSED, SIGNAL_LUMA_WEIGHTS, bandPercentText, bandStopsText, falseColourOf, rec709Oetf, signalAtStops, stopsFromGrey, videoSignalPercent } from "./falseColour";

/** Every edge, in stops (exact) and in percent (pinned, from the OETF), with the colours. */
const expected = [
  ["purple", -Infinity, -5, 0, 2.5313, [0.55, 0.15, 0.85]],
  ["blue", -5, -13 / 3, 2.5313, 4.0181, [0.1, 0.35, 1]],
  ["teal", -13 / 6, -11 / 6, 15.9444, 18.7761, [0, 0.5, 0.5]],
  ["green", -1 / 6, 1 / 6, 38.3273, 43.6116, [0.1, 0.8, 0.2]],
  ["pink", 5 / 6, 7 / 6, 55.9805, 63.1989, [1, 0.55, 0.75]],
  ["orange", 11 / 6, 13 / 6, 80.0953, 89.9561, [1, 0.46, 0]],
  ["yellow", 13 / 6, 2.45, 89.9561, 99.1827, [1, 0.9, 0.1]],
  ["red", 2.45, Infinity, 99.1827, 100, [0.95, 0.1, 0.1]],
] as const;

describe("false colour", () => {
  it("the table holds the eight bands in exposure order, each edge stored in stops and pinned in percent", () => {
    expect(FALSE_COLOUR_BANDS).toHaveLength(8);
    FALSE_COLOUR_BANDS.forEach((b, i) => {
      const [name, fromStops, toStops, from, to, rgb] = expected[i]!;
      expect(b.name).toBe(name);
      expect(b.fromStops).toBe(fromStops);
      expect(b.toStops).toBe(toStops);
      expect(b.from).toBeCloseTo(from, 4);
      expect(b.to).toBeCloseTo(to, 4);
      expect([...b.rgb]).toEqual([...rgb]);
    });
  });
  it("percent and stops of every edge agree through the core functions", () => {
    for (const b of FALSE_COLOUR_BANDS) {
      expect(b.from).toBe(signalAtStops(b.fromStops));
      expect(b.to).toBe(signalAtStops(b.toStops));
      if (Number.isFinite(b.fromStops)) expect(stopsFromGrey(b.from)).toBeCloseTo(b.fromStops, 9);
      if (Number.isFinite(b.toStops)) expect(stopsFromGrey(b.to)).toBeCloseTo(b.toStops, 9);
    }
  });
  it("bands follow each other upward and never overlap; orange ends where yellow starts (no gap: a matte white of about 80% reads orange)", () => {
    for (let i = 1; i < FALSE_COLOUR_BANDS.length; i++) expect(FALSE_COLOUR_BANDS[i]!.from).toBeGreaterThanOrEqual(FALSE_COLOUR_BANDS[i - 1]!.to);
    expect(FALSE_COLOUR_BANDS[5]!.toStops).toBe(FALSE_COLOUR_BANDS[6]!.fromStops);
    expect(FALSE_COLOUR_BANDS[5]!.to).toBe(FALSE_COLOUR_BANDS[6]!.from);
    // An 80% reflector exposed by the convention (18% grey on 18%): log2(0.8 / 0.18) = +2.15 stops.
    const white80 = 0.8;
    expect(falseColourOf(videoSignalPercent(white80, white80, white80))).toEqual(FALSE_COLOUR_BANDS[5]!.rgb);
  });
  it("the eight colours are distinct, valid sRGB", () => {
    const keys = new Set(FALSE_COLOUR_BANDS.map((b) => b.rgb.join(",")));
    expect(keys.size).toBe(8);
    for (const b of FALSE_COLOUR_BANDS) for (const c of b.rgb) expect(c >= 0 && c <= 1).toBe(true);
  });
  it("each band returns its colour at its start, centre and just below its end", () => {
    for (const b of FALSE_COLOUR_BANDS) {
      expect(falseColourOf(b.from)).toEqual(b.rgb);
      expect(falseColourOf((b.from + b.to) / 2)).toEqual(b.rgb);
      expect(falseColourOf(b.to - 1e-9)).toEqual(b.rgb);
    }
  });
  it("bands are [from, to): a shared edge belongs to the upper band, 100 belongs to red", () => {
    expect(falseColourOf(FALSE_COLOUR_BANDS[1]!.from)).toEqual(FALSE_COLOUR_BANDS[1]!.rgb);
    expect(falseColourOf(FALSE_COLOUR_BANDS[7]!.from)).toEqual(FALSE_COLOUR_BANDS[7]!.rgb);
    expect(falseColourOf(100)).toEqual(FALSE_COLOUR_BANDS[7]!.rgb);
  });
  it("null between bands and outside 0..100", () => {
    for (const v of [4.1, 10, 15.9, 18.8, 30, 38.3, 43.62, 50, 55.97, 63.2, 70, 80.09, -0.1, 100.1, NaN]) expect(falseColourOf(v)).toBeNull();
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
    expect(falseColourOf(videoSignalPercent(0.18, 0.18, 0.18))).toEqual(FALSE_COLOUR_BANDS[3]!.rgb);
  });
});

describe("band stop ranges for the legend", () => {
  it("each band's range in stops from 18% grey, at most two decimals, signed with a true minus; the open ends say below and above", () => {
    expect(FALSE_COLOUR_BANDS.map((_, i) => bandStopsText(i))).toEqual([
      "below −5 stops",
      "−5 to −4.33 stops",
      "−2.17 to −1.83 stops",
      "−0.17 to +0.17 stops",
      "+0.83 to +1.17 stops",
      "+1.83 to +2.17 stops",
      "+2.17 to +2.45 stops",
      "above +2.45 stops",
    ]);
  });
  it("each band's percent range, one decimal", () => {
    expect(FALSE_COLOUR_BANDS.map((_, i) => bandPercentText(i))).toEqual(["0–2.5%", "2.5–4%", "15.9–18.8%", "38.3–43.6%", "56–63.2%", "80.1–90%", "90–99.2%", "99.2–100%"]);
  });
  it("nothing for an index outside the table", () => {
    expect(bandPercentText(-1)).toBe("");
    expect(bandStopsText(-1)).toBe("");
    expect(bandStopsText(FALSE_COLOUR_BANDS.length)).toBe("");
  });
  it("the signal 18% grey gives, rounded, for the help text", () => {
    expect(Math.round(videoSignalPercent(MID_GREY_EXPOSED, MID_GREY_EXPOSED, MID_GREY_EXPOSED))).toBe(41);
  });
});

describe("non-finite inputs", () => {
  it("the OETF: NaN reads 0 (no light), Infinity stays Infinity (clamped by the signal)", () => {
    expect(rec709Oetf(NaN)).toBe(0);
    expect(rec709Oetf(-Infinity)).toBe(0);
    expect(rec709Oetf(Infinity)).toBe(Infinity);
    expect(videoSignalPercent(Infinity, Infinity, Infinity)).toBe(100);
    expect(videoSignalPercent(NaN, NaN, NaN)).toBe(0);
  });
  it("stops from grey: Infinity is held at 100% (full scale), NaN gives NaN", () => {
    expect(stopsFromGrey(Infinity)).toBeCloseTo(Math.log2(1 / 0.18), 10);
    expect(stopsFromGrey(-Infinity)).toBe(-Infinity);
    expect(stopsFromGrey(NaN)).toBeNaN();
  });
  it("signal at stops: the open ends are 0 and 100", () => {
    expect(signalAtStops(-Infinity)).toBe(0);
    expect(signalAtStops(Infinity)).toBe(100);
  });
});

describe("the signal inverts to the exposed value", () => {
  it("0.18 * 2^stopsFromGrey(signal of a neutral L) is L (what the browser tests use to read exposure back from the shader's signal)", () => {
    for (const L of [0.01, 0.09, 0.18, 0.36]) expect(MID_GREY_EXPOSED * 2 ** stopsFromGrey(videoSignalPercent(L, L, L))).toBeCloseTo(L, 9);
    expect(SIGNAL_LUMA_WEIGHTS.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 9);
  });
});
