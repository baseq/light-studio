/**
 * The exposure range. M1 allowed -6 to 20 with the constant 1.2; moved with the constant (log2(1.2 / 0.694) = 0.79) and rounded to tenths,
 * so the brightest and darkest images are M1's to within 0.01 stop and every M1 exposure migrates into the range.
 */
export const MIN_EV = -5.2;
export const MAX_EV = 20.8;

/** Reflectance of the 18% grey card exposure is metered against. */
const MID_GREY = 0.18;
/**
 * Exposure calibration: the image is scaled by 1 / (0.694 * 2^EV), so a luminance a reflected-light meter with K = 12.5 reads as that EV
 * (0.125 * 2^EV nits) renders at 18%, as with a handheld meter. Before scene version 4 the constant was 1.2; the 3-to-4 migration raises
 * every stored EV by log2(1.2 / 0.694) so scenes look the same.
 */
export const EXPOSURE_CONSTANT = 0.694;

/**
 * Renderer exposure multiplier for an exposure value: 1 / (0.694 * 2^ev). `ev` is clamped to
 * MIN_EV..MAX_EV (NaN reads as 0), so the result is always finite and positive.
 */
export function exposureFromEv(ev: number): number {
  const e = Number.isNaN(ev) ? 0 : Math.min(MAX_EV, Math.max(MIN_EV, ev));
  return 1 / (EXPOSURE_CONSTANT * 2 ** e);
}

/**
 * The EV that lands an average scene luminance of `nits` on 18% grey: log2(nits / (0.18 * 0.694)),
 * clamped to MIN_EV..MAX_EV. Zero, negative and NaN luminance give MIN_EV; +Infinity gives MAX_EV.
 */
export function evForAverageLuminance(nits: number): number {
  if (!(nits > 0)) return MIN_EV;
  const ev = Math.log2(nits / (MID_GREY * EXPOSURE_CONSTANT));
  return Math.min(MAX_EV, Math.max(MIN_EV, ev));
}
