/** Rec. 709 luma weights, applied to the per-channel video signal (R'G'B' after the BT.709 OETF). */
export const SIGNAL_LUMA_WEIGHTS: readonly [number, number, number] = Object.freeze([0.2126, 0.7152, 0.0722]) as readonly [number, number, number];

/** The BT.709 OETF's constants: linear segment slope and break, power-law gain, exponent and offset. */
export const REC709_OETF = Object.freeze({ slope: 4.5, linearBelow: 0.018, gain: 1.099, exponent: 0.45, offset: 0.099 });

/** The exposed linear value a correctly metered 18% reflector has (radiance times the camera's exposure scale). */
export const MID_GREY_EXPOSED = 0.18;

/** BT.709 OETF of an exposed linear value L (0 for L <= 0): 4.5 L below 0.018, else 1.099 L^0.45 - 0.099. Not clamped above. */
export function rec709Oetf(L: number): number {
  const { slope, linearBelow, gain, exponent, offset } = REC709_OETF;
  if (!(L > 0)) return 0;
  return L < linearBelow ? slope * L : gain * L ** exponent - offset;
}

/**
 * The false-colour signal: the Rec. 709 luma of the BT.709 OETF of each channel of the exposed scene-linear value (radiance times the
 * camera's exposure scale, times coverage), as a percent of full scale, clamped to 0..100. The camera's exposure only: not the on-screen
 * picture's tone curve.
 */
export function videoSignalPercent(r: number, g: number, b: number): number {
  const [wr, wg, wb] = SIGNAL_LUMA_WEIGHTS;
  const v = 100 * (wr * rec709Oetf(r) + wg * rec709Oetf(g) + wb * rec709Oetf(b));
  return Math.min(100, Math.max(0, v));
}

/** Stops from 18% grey of a neutral value whose signal is `percent` (the inverse of the OETF): -Infinity at 0. */
export function stopsFromGrey(percent: number): number {
  const { slope, linearBelow, gain, exponent, offset } = REC709_OETF;
  const V = Math.min(100, Math.max(0, percent)) / 100;
  if (V <= 0) return -Infinity;
  const L = V < slope * linearBelow ? V / slope : ((V + offset) / gain) ** (1 / exponent);
  return Math.log2(L / MID_GREY_EXPOSED);
}


/**
 * A false-colour band, anchored in stops from 18% grey: `fromStops` (inclusive) to `toStops` (exclusive, except the last band, which holds
 * everything above its lower edge up to 100%), and the same edges as video signal (videoSignalPercent of a neutral surface at those stops),
 * `from` and `to` in percent of full scale, derived from the stops through the BT.709 OETF so the two can never disagree. A first band from
 * -Infinity starts at 0%, a last band to +Infinity ends at 100%. Its colour is sRGB components 0..1.
 */
export type FalseColourBand = {
  name: string;
  fromStops: number;
  toStops: number;
  from: number;
  to: number;
  rgb: readonly [number, number, number];
};

/** The signal (percent) of a neutral surface `stops` from 18% grey: 0 at -Infinity, 100 at +Infinity. */
export function signalAtStops(stops: number): number {
  if (stops === -Infinity) return 0;
  if (stops === Infinity) return 100;
  const L = MID_GREY_EXPOSED * 2 ** stops;
  return videoSignalPercent(L, L, L);
}

const band = (name: string, fromStops: number, toStops: number, rgb: [number, number, number]): FalseColourBand =>
  Object.freeze({ name, fromStops, toStops, from: signalAtStops(fromStops), to: signalAtStops(toStops), rgb: Object.freeze(rgb) });

/**
 * The false-colour bands, in exposure order (the table, each band and each colour are frozen, so a caller cannot change them): the single
 * source for the shader (as percentages) and the legend. Signal outside every band shows as grey at its own level. Edges are stored in stops
 * from 18% grey (decision 10 in section 19 of the spec); percentages are derived.
 *
 * | name   | stops (exact)        | percent           | sRGB (0..1)       |
 * | ------ | -------------------- | ----------------- | ----------------- |
 * | purple | below -5             | 0 to 2.531        | 0.55, 0.15, 0.85  |
 * | blue   | -5 to -13/3          | 2.531 to 4.018    | 0.10, 0.35, 1.00  |
 * | teal   | -13/6 to -11/6       | 15.944 to 18.776  | 0.00, 0.50, 0.50  |
 * | green  | -1/6 to +1/6         | 38.327 to 43.612  | 0.10, 0.80, 0.20  |
 * | pink   | +5/6 to +7/6         | 55.981 to 63.199  | 1.00, 0.55, 0.75  |
 * | orange | +11/6 to +13/6       | 80.095 to 89.956  | 1.00, 0.46, 0.00  |
 * | yellow | +13/6 to +2.45       | 89.956 to 99.183  | 1.00, 0.90, 0.10  |
 * | red    | above +2.45          | 99.183 to 100     | 0.95, 0.10, 0.10  |
 *
 * Teal, green, pink and orange are two stops under, grey, one and two stops over, each about a sixth of a stop either side; orange runs on
 * to where yellow starts (ruling of 2026-11-26: it ended at +2.1 before, and a matte white of about 78-81% reflectance, +2.1 to +2.17
 * stops, fell between the two and read uncoloured). Purple, blue, yellow and red keep the conventional edges' meaning: blue ends near 4%, yellow covers the last
 * fraction of a stop under Rec. 709 white, red is over it.
 */
export const FALSE_COLOUR_BANDS: readonly FalseColourBand[] = Object.freeze([
  band('purple', -Infinity, -5, [0.55, 0.15, 0.85]),
  band('blue', -5, -13 / 3, [0.1, 0.35, 1]),
  band('teal', -13 / 6, -11 / 6, [0, 0.5, 0.5]),
  band('green', -1 / 6, 1 / 6, [0.1, 0.8, 0.2]),
  band('pink', 5 / 6, 7 / 6, [1, 0.55, 0.75]),
  band('orange', 11 / 6, 13 / 6, [1, 0.46, 0]),
  band('yellow', 13 / 6, 2.45, [1, 0.9, 0.1]),
  band('red', 2.45, Infinity, [0.95, 0.1, 0.1]),
]);

/** The colour for a signal in percent (0..100), or null (show as grey) between bands and outside 0..100. */
export function falseColourOf(signalPercent: number): readonly [number, number, number] | null {
  if (!(signalPercent >= 0 && signalPercent <= 100)) return null;
  const last = FALSE_COLOUR_BANDS.length - 1;
  for (let i = 0; i <= last; i++) {
    const b = FALSE_COLOUR_BANDS[i]!;
    if (signalPercent >= b.from && (signalPercent < b.to || (i === last && signalPercent <= b.to))) return b.rgb;
  }
  return null;
}

/** Stops as the legend prints them: a sign, a true minus, at most two decimals (trailing zeros dropped): -5, -2.17, +2.1, +2.45. */
function signedStops(s: number): string {
  const r = Math.round(Math.abs(s) * 100) / 100;
  return `${s < 0 ? '−' : '+'}${String(r)}`;
}

/** What band `index` of FALSE_COLOUR_BANDS means for a neutral surface, in stops from 18% grey: "below …", "above …" or "a to b stops". */
export function bandStopsText(index: number): string {
  const b = FALSE_COLOUR_BANDS[index];
  if (!b) return '';
  if (b.fromStops === -Infinity) return `below ${signedStops(b.toStops)} stops`;
  if (b.toStops === Infinity) return `above ${signedStops(b.fromStops)} stops`;
  return `${signedStops(b.fromStops)} to ${signedStops(b.toStops)} stops`;
}

/** A percentage as the legend prints it: one decimal, trailing zero dropped (2.5, 4, 15.9, 100). */
function percentText(v: number): string {
  return String(Math.round(v * 10) / 10);
}

/** Band `index`'s signal range as the legend prints it: "38.3–43.6%". */
export function bandPercentText(index: number): string {
  const b = FALSE_COLOUR_BANDS[index];
  return b ? `${percentText(b.from)}–${percentText(b.to)}%` : '';
}
