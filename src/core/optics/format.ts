/** Strips trailing zeros after a decimal point, keeping at least one decimal: "0.800" -> "0.8", "1.00" -> "1.0". */
function trimmed(text: string): string {
  const t = text.includes('.') ? text.replace(/0+$/, '') : text;
  return t.endsWith('.') ? `${t}0` : t.includes('.') ? t : `${t}.0`;
}

/**
 * An exposure time for display. "1/N s" when N = 1 / seconds is within 0.5% of a whole number of at least 2 (so 1/47.952 s, 180 degrees at
 * 23.976 fps, reads "1/48 s"); otherwise decimal seconds to three significant figures with trailing zeros dropped ("0.8 s", "0.667 s", "1.0 s"),
 * which is within 0.5% of the true time.
 */
export function formatShutterSpeed(seconds: number): string {
  const n = 1 / seconds;
  const whole = Math.round(n);
  if (whole >= 2 && Math.abs(n - whole) / n <= 0.005) return `1/${whole} s`;
  return `${trimmed(seconds.toPrecision(3))} s`;
}

/** An exposure value to one decimal, never "-0.0" (a value that rounds to zero shows as "0.0"). */
export function formatEv(ev: number): string {
  return (Number(ev.toFixed(1)) + 0).toFixed(1);
}

/** A distance in metres: two decimals below 10 m, one from 10 m to 100 m, whole metres from 100 m. */
function metresAt(v: number, extra = 0): string {
  const decimals = v < 10 ? 2 : v < 100 ? 1 : 0;
  return `${v.toFixed(decimals + extra)} m`;
}

export const formatMetres = (v: number): string => metresAt(v);

/**
 * The depth of field as "from N m to F m" (F is "∞" when the far limit is infinite), with the precision of {@link formatMetres}. When the near
 * and far limits would print the same, as at a long, fast lens focused close, decimals are added until they differ (up to six).
 */
export function formatInFocus(nearM: number, farM: number): string {
  if (!Number.isFinite(farM)) return `from ${metresAt(nearM)} to ∞`;
  for (let extra = 0; extra <= 6; extra++) {
    const near = metresAt(nearM, extra);
    const far = metresAt(farM, extra);
    if (near !== far || extra === 6) return `from ${near} to ${far}`;
  }
  return '';
}
