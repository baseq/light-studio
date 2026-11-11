export const MIN_EV = -6;
export const MAX_EV = 20;

/** Reflectance of the 18% grey card exposure is metered against. */
const MID_GREY = 0.18;
/** Scene-unit calibration: exposure = 1 / (1.2 * 2^EV). */
const EXPOSURE_CALIBRATION = 1.2;

/**
 * Renderer exposure multiplier for an exposure value: 1 / (1.2 * 2^ev). `ev` is clamped to
 * -6..20 (NaN reads as 0), so the result is always finite and positive.
 */
export function exposureFromEv(ev: number): number {
  const e = Number.isNaN(ev) ? 0 : Math.min(MAX_EV, Math.max(MIN_EV, ev));
  return 1 / (EXPOSURE_CALIBRATION * 2 ** e);
}

/**
 * The EV that lands an average scene luminance of `nits` on 18% grey: log2(nits / (0.18 * 1.2)),
 * clamped to -6..20. Zero, negative and NaN luminance give -6; +Infinity gives 20.
 */
export function evForAverageLuminance(nits: number): number {
  if (!(nits > 0)) return MIN_EV;
  const ev = Math.log2(nits / (MID_GREY * EXPOSURE_CALIBRATION));
  return Math.min(MAX_EV, Math.max(MIN_EV, ev));
}
