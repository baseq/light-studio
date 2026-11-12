/**
 * A false-colour band: display signal from `from` (inclusive) to `to` (exclusive, except the last band, which includes 100),
 * in percent of full display signal, and its colour as sRGB components 0..1.
 */
export type FalseColourBand = { from: number; to: number; rgb: [number, number, number]; name: string };

/**
 * The false-colour bands, the single source for the shader and the legend. Signal outside every band shows as grey.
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
export const FALSE_COLOUR_BANDS: readonly FalseColourBand[] = [
  { name: 'purple', from: 0, to: 2.5, rgb: [0.55, 0.15, 0.85] },
  { name: 'blue', from: 2.5, to: 4, rgb: [0.1, 0.35, 1] },
  { name: 'green', from: 38, to: 42, rgb: [0.1, 0.8, 0.2] },
  { name: 'pink', from: 52, to: 56, rgb: [1, 0.55, 0.75] },
  { name: 'yellow', from: 97, to: 99, rgb: [1, 0.9, 0.1] },
  { name: 'red', from: 99, to: 100, rgb: [0.95, 0.1, 0.1] },
];

/** The colour for a display signal in percent (0..100), or null (show as grey) between bands and outside 0..100. */
export function falseColourOf(signalPercent: number): [number, number, number] | null {
  if (!(signalPercent >= 0 && signalPercent <= 100)) return null;
  const last = FALSE_COLOUR_BANDS.length - 1;
  for (let i = 0; i <= last; i++) {
    const b = FALSE_COLOUR_BANDS[i]!;
    if (signalPercent >= b.from && (signalPercent < b.to || (i === last && signalPercent <= b.to))) return b.rgb;
  }
  return null;
}
