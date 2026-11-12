/**
 * A false-colour band: display signal from `from` (inclusive) to `to` (exclusive, except the last band, which includes 100),
 * in percent of full display signal, and its colour as sRGB components 0..1.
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
 * | yellow | 97 to 99  | 1.00, 0.90, 0.10    |
 * | red    | 99 to 100 | 0.95, 0.10, 0.10    |
 */
const band = (name: string, from: number, to: number, rgb: [number, number, number]): FalseColourBand =>
  Object.freeze({ name, from, to, rgb: Object.freeze(rgb) });

export const FALSE_COLOUR_BANDS: readonly FalseColourBand[] = Object.freeze([
  band('purple', 0, 2.5, [0.55, 0.15, 0.85]),
  band('blue', 2.5, 4, [0.1, 0.35, 1]),
  band('green', 38, 42, [0.1, 0.8, 0.2]),
  band('pink', 52, 56, [1, 0.55, 0.75]),
  band('yellow', 97, 99, [1, 0.9, 0.1]),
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
