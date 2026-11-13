/**
 * A false-colour band: video signal (videoSignalPercent) from `from` (inclusive) to `to` (exclusive, except the last band, which includes
 * 100), in percent of full scale, and its colour as sRGB components 0..1.
 */
export type FalseColourBand = { from: number; to: number; rgb: readonly [number, number, number]; name: string };

/**
 * The false-colour bands (the table, each band and each colour are frozen, so a caller cannot change them), the single source for the shader and the legend. Signal outside every band shows as grey.
 *
 * | name   | percent   | sRGB (0..1)         |
 * | ------ | --------- | ------------------- |
 * | purple | 0 to 2.5  | 0.55, 0.15, 0.85    |
 * | blue   | 2.5 to 4  | 0.10, 0.35, 1.00    |
 * | green  | 38 to 42  | 0.10, 0.80, 0.20    |
 * | pink   | 52 to 56  | 1.00, 0.55, 0.75    |
 * | yellow | 90 to 99  | 1.00, 0.90, 0.10    |
 * | red    | 99 to 100 | 0.95, 0.10, 0.10    |
 */
const band = (name: string, from: number, to: number, rgb: [number, number, number]): FalseColourBand =>
  Object.freeze({ name, from, to, rgb: Object.freeze(rgb) });

export const FALSE_COLOUR_BANDS: readonly FalseColourBand[] = Object.freeze([
  band('purple', 0, 2.5, [0.55, 0.15, 0.85]),
  band('blue', 2.5, 4, [0.1, 0.35, 1]),
  band('green', 38, 42, [0.1, 0.8, 0.2]),
  band('pink', 52, 56, [1, 0.55, 0.75]),
  // 90, not the conventional 97: under the Rec. 709 signal 97 to 99% is 0.05 stop wide and would never show.
  band('yellow', 90, 99, [1, 0.9, 0.1]),
  band('red', 99, 100, [0.95, 0.1, 0.1]),
]);

/** The colour for a display signal in percent (0..100), or null (show as grey) between bands and outside 0..100. */
export function falseColourOf(signalPercent: number): readonly [number, number, number] | null {
  if (!(signalPercent >= 0 && signalPercent <= 100)) return null;
  const last = FALSE_COLOUR_BANDS.length - 1;
  for (let i = 0; i <= last; i++) {
    const b = FALSE_COLOUR_BANDS[i]!;
    if (signalPercent >= b.from && (signalPercent < b.to || (i === last && signalPercent <= b.to))) return b.rgb;
  }
  return null;
}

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

/** Stops as the legend prints them: one decimal, a sign, a true minus. */
function signedStops(s: number): string {
  const r = Math.round(s * 10) / 10;
  return `${r < 0 ? '−' : '+'}${Math.abs(r).toFixed(1)}`;
}

/**
 * What band `index` of FALSE_COLOUR_BANDS means for a neutral surface, in stops from 18% grey (stopsFromGrey of its edges): "below …" for a
 * band from 0, "above …" for the last band (it holds everything over its lower edge), else "a to b stops".
 */
export function bandStopsText(index: number): string {
  const b = FALSE_COLOUR_BANDS[index];
  if (!b) return '';
  if (index === FALSE_COLOUR_BANDS.length - 1) return `above ${signedStops(stopsFromGrey(b.from))} stops`;
  if (b.from <= 0) return `below ${signedStops(stopsFromGrey(b.to))} stops`;
  return `${signedStops(stopsFromGrey(b.from))} to ${signedStops(stopsFromGrey(b.to))} stops`;
}
