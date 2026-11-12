/**
 * The conventional marked f-numbers, one per third of a stop, from the schema's widest aperture (0.95) to its narrowest (32).
 * The exact series is `sqrt(2)^(n / 3)` (see {@link exactFNumber}); the marks are what lenses show, rounded, so they are data.
 * 0.95 is the schema's lower limit, a conventional fast-lens mark that lies between the exact stops 0.89 and 1.
 */
export const F_NUMBER_STOPS: readonly number[] = Object.freeze([
  0.95, 1, 1.1, 1.2, 1.4, 1.6, 1.8, 2, 2.2, 2.5, 2.8, 3.2, 3.5, 4, 4.5, 5, 5.6, 6.3, 7.1, 8, 9, 10, 11, 13, 14, 16, 18, 20, 22, 25, 29, 32,
]);

/** The standard third-stop ISO values from 50 to 25600 (exact series: {@link exactIso}). */
export const ISO_STOPS: readonly number[] = Object.freeze([
  50, 64, 80, 100, 125, 160, 200, 250, 320, 400, 500, 640, 800, 1000, 1250, 1600, 2000, 2500, 3200, 4000, 5000, 6400, 8000, 10000, 12800, 16000, 20000, 25600,
]);

/** The exact f-number `n` third-stops from f/1: `sqrt(2)^(n / 3)`. */
export function exactFNumber(n: number): number {
  return Math.SQRT2 ** (n / 3);
}

/** The exact ISO `n` third-stops from ISO 100: `100 * 2^(n / 3)`. */
export function exactIso(n: number): number {
  return 100 * 2 ** (n / 3);
}

/**
 * The next value of a series above (`direction` 1) or below (-1) `value`, which need not be on the series; `value` itself when there is
 * none (at or beyond the end). Values within 1e-9 relative of a series value count as on it.
 */
export function stepStop(series: readonly number[], value: number, direction: 1 | -1): number {
  const same = (a: number) => Math.abs(a - value) <= 1e-9 * Math.abs(a);
  if (direction === 1) return series.find((s) => s > value && !same(s)) ?? value;
  for (let i = series.length - 1; i >= 0; i--) {
    const s = series[i] as number;
    if (s < value && !same(s)) return s;
  }
  return value;
}
