/** Strips trailing zeros after a decimal point, keeping at least one decimal: "0.800" -> "0.8", "1.00" -> "1.0". */
function trimmed(text: string): string {
  const t = text.includes('.') ? text.replace(/0+$/, '') : text;
  return t.endsWith('.') ? `${t}0` : t.includes('.') ? t : `${t}.0`;
}

/**
 * An exposure time for display. "1/N s" when N, the whole number nearest 1 / seconds, is at least 2 and the time it shows, 1/N s, is within 0.5%
 * of `seconds` (so 1/47.952 s, 180 degrees at 23.976 fps, reads "1/48 s"); otherwise decimal seconds to three significant figures with trailing
 * zeros dropped ("0.8 s", "0.667 s", "1.0 s"), which is within 0.5% of `seconds` too.
 */
export function formatShutterSpeed(seconds: number): string {
  const whole = Math.round(1 / seconds);
  if (whole >= 2 && Math.abs(1 / whole - seconds) / seconds <= 0.005) return `1/${whole} s`;
  return `${trimmed(seconds.toPrecision(3))} s`;
}

/** An exposure value to one decimal, never "-0.0" (a value that rounds to zero shows as "0.0"). */
export function formatEv(ev: number): string {
  return (Number(ev.toFixed(1)) + 0).toFixed(1);
}

/**
 * The decimals a distance is printed with: two below 10 m, one from 10 m to 100 m, none from 100 m, chosen from the value as it will print, so
 * 9.996 (which prints as 10.0, not 10.00) and 99.96 (100, not 100.0) cross the boundary with it.
 */
function decimalsFor(v: number): number {
  if (Number(v.toFixed(2)) < 10) return 2;
  return Number(v.toFixed(1)) < 100 ? 1 : 0;
}

/** A distance in metres: two decimals below 10 m, one from 10 m to 100 m, whole metres from 100 m (by the printed value). */
export const formatMetres = (v: number): string => `${v.toFixed(decimalsFor(v))} m`;

/**
 * The depth of field as "from N m to F m" (F is "∞" when the far limit is infinite). Both limits print with the same number of decimals, the
 * finer of the two by {@link formatMetres}'s rule; when they would still be the same number, decimals are added until they differ (up to nine).
 */
export function formatInFocus(nearM: number, farM: number): string {
  if (!Number.isFinite(farM)) return `from ${formatMetres(nearM)} to ∞`;
  let decimals = Math.max(decimalsFor(nearM), decimalsFor(farM));
  while (decimals < 9 && Number(nearM.toFixed(decimals)) === Number(farM.toFixed(decimals))) decimals++;
  return `from ${nearM.toFixed(decimals)} m to ${farM.toFixed(decimals)} m`;
}

/** "1.0 stop" or "2.3 stops": a positive count of stops to one decimal. */
const stopsText = (stops: number): string => {
  const t = stops.toFixed(1);
  return t === '1.0' ? `${t} stop` : `${t} stops`;
};

/**
 * How the last metered average sits against 18% grey (stops: positive over, negative under): "+0.0 stops" when it is on grey to one decimal,
 * otherwise "1.3 stops over" or "2.0 stops under".
 */
export function formatExposureOffset(stops: number): string {
  if (Math.abs(stops) < 0.05) return '+0.0 stops';
  return `${stopsText(Math.abs(stops))} ${stops > 0 ? 'over' : 'under'}`;
}

/** The ND range a camera offers (stops), for the note's suggestion. */
const MAX_ND = 10;

/**
 * The note Auto leaves when the ISO it needed was outside the camera's range and was clamped to `iso`: how far the image is still off and
 * what to change. `clampedStops` is from `isoForEv`: negative when still too bright, positive when still too dark. `ndStops` is the ND
 * already in: too bright, the suggested ND is the total; too dark, removing it comes first (how much of it, or all of it and what else). Null when Auto was not clamped, or by less than shows at one decimal.
 */
export function autoIsoNote(clampedStops: number, iso: number, ndStops: number): string | null {
  if (Math.abs(clampedStops) < 0.05) return null;
  const at = `at ISO ${Math.round(iso)}`;
  if (clampedStops > 0) {
    const still = `Still ${stopsText(clampedStops)} under ${at}.`;
    const elsewhere = 'open the aperture, lengthen the shutter or add light.';
    // ND in front of the lens is the first thing to take away.
    if (ndStops < 0.05) return `${still} ${elsewhere[0]!.toUpperCase()}${elsewhere.slice(1)}`;
    if (clampedStops < ndStops - 0.05) return `${still} Remove ND (${clampedStops.toFixed(1)} of your ${ndStops.toFixed(1)} stops would do it).`;
    if (clampedStops <= ndStops + 0.05) return `${still} Remove the ND (all ${stopsText(ndStops)} would do it).`;
    return `${still} Remove the ND and you are still ${stopsText(clampedStops - ndStops)} under: ${elsewhere}`;
  }
  const over = -clampedStops;
  const nd = ndStops + over;
  return nd <= MAX_ND + 0.05
    ? `Still ${stopsText(over)} over ${at}. Close the aperture or add ND (ND ${nd.toFixed(1)} would do it).`
    : `Still ${stopsText(over)} over ${at}. Close the aperture and add ND (ND ${MAX_ND} alone is not enough).`;
}

/** The note "Copy to viewer" leaves when the camera's EV100 is beyond the viewer's range and the viewer was set to `set`, its limit. */
export function viewerCopyNote(ev100: number, set: number): string {
  return `The viewer's exposure stops at ${formatEv(set)} EV: set to ${formatEv(set)}, the camera is at ${formatEv(ev100)}.`;
}
