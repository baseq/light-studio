import { MIN_SCALE } from './math/snap';

const DECIMAL = /^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i;

/** Parses a typed number. Null for blank, non-numeric (including hex), NaN or infinite input. */
export function parseFiniteNumber(text: string): number | null {
  const t = text.trim();
  if (!DECIMAL.test(t)) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

/** As parseFiniteNumber, and null when below MIN_SCALE. */
export function parseScale(text: string): number | null {
  const n = parseFiniteNumber(text);
  return n === null || n < MIN_SCALE ? null : n;
}
