/**
 * The viewer's exposure range (the editor view's EV). M1 allowed -6 to 20 with the constant 1.2, which is -5.21 to 20.79 with 0.694
 * (log2(1.2 / 0.694) = 0.79 stops up): -6 to 24 holds every M1 exposure exactly, and reaches a sunlit scene's bright end. A document valid
 * with the earlier -5.2 to 20.8 stays valid.
 */
export const MIN_EV = -6;
export const MAX_EV = 24;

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
export function exposureScale(ev: number): number {
  const e = Number.isNaN(ev) ? 0 : Math.min(MAX_EV, Math.max(MIN_EV, ev));
  return 1 / (EXPOSURE_CONSTANT * 2 ** e);
}

/** How far from EV 0 `cameraExposureScale` lets an exposure value be, so its result stays finite and positive in double precision. */
const MAX_CAMERA_STOPS = 128;

/**
 * Exposure multiplier of a camera at exposure value `ev100` (from {@link cameraEv100}): 1 / (0.694 * 2^EV100), the same convention as
 * {@link exposureScale} but not clamped to the viewer's range: a camera's settings span EV100 from about -8.2 to +36.4, and realistic
 * daylight settings already lie above the viewer's 20.8. NaN reads as 0; anything beyond 128 stops either way (only infinities) is held
 * there, so the result is always finite and positive.
 */
export function cameraExposureScale(ev100: number): number {
  const e = Number.isNaN(ev100) ? 0 : Math.min(MAX_CAMERA_STOPS, Math.max(-MAX_CAMERA_STOPS, ev100));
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

/** The ISO range a camera offers. */
const MIN_ISO = 50;
const MAX_ISO = 25600;
/** How far from ISO 100 `isoForEv` lets a wanted ISO be, so its result stays finite. */
const MAX_STOPS = 64;

/**
 * Exposure time in seconds for a shutter angle (degrees) at a frame rate (frames per second):
 * `shutterAngle / (360 * frameRate)`. 180 degrees at 24 fps is 1/48 s.
 */
export function shutterSeconds(shutterAngle: number, frameRate: number): number {
  return shutterAngle / (360 * frameRate);
}

/**
 * The exposure value, in stops, of a camera's settings referenced to ISO 100:
 * `log2(N^2 / t) - log2(ISO / 100) + ndStops`. `fNumber` is the f-number N, `shutterS` the exposure time t in seconds,
 * `iso` the sensitivity, `ndStops` the neutral density in stops. A brighter scene needs a higher value.
 */
export function cameraEv100(fNumber: number, shutterS: number, iso: number, ndStops: number): number {
  return Math.log2((fNumber * fNumber) / shutterS) - Math.log2(iso / 100) + ndStops;
}

/**
 * The ISO that makes the camera's exposure equal `ev100` (stops at ISO 100), holding the f-number, the exposure time (s)
 * and the ND (stops): the exact inverse of {@link cameraEv100} in ISO, `100 * 2^(log2(N^2 / t) + ndStops - ev100)`,
 * clamped to 50..25600. `clampedStops` is how far the clamped result is off, in stops: positive when the image is still
 * too dark (more ISO than the camera has would be needed), negative when still too bright, 0 when not clamped.
 * Both results are always finite: a NaN input gives ISO 100 and 0 stops; an infinite or zero shutter time (or any input
 * that puts the wanted ISO more than 64 stops from ISO 100) is treated as 64 stops, so it gives the nearest limit
 * and a `clampedStops` of at most 64 stops either way.
 */
export function isoForEv(
  ev100: number,
  fNumber: number,
  shutterS: number,
  ndStops: number,
): { iso: number; clampedStops: number } {
  const stops = Math.log2((fNumber * fNumber) / shutterS) + ndStops - ev100;
  if (Number.isNaN(stops)) return { iso: 100, clampedStops: 0 };
  const wanted = 100 * 2 ** Math.min(MAX_STOPS, Math.max(-MAX_STOPS, stops));
  const iso = Math.min(MAX_ISO, Math.max(MIN_ISO, wanted));
  return { iso, clampedStops: iso === wanted ? 0 : Math.log2(wanted / iso) };
}

/**
 * The camera EV100 that lands an average luminance of `nits` on 18% grey: log2(nits / (0.18 * 0.694)), as {@link evForAverageLuminance}
 * but not clamped to the viewer's range (a camera's settings reach beyond it). Null for zero, negative, NaN or infinite luminance: there is
 * no reading then, and callers must not treat it as a dark scene.
 */
export function meteredEv100(nits: number): number | null {
  if (!(nits > 0) || !Number.isFinite(nits)) return null;
  return Math.log2(nits / (MID_GREY * EXPOSURE_CONSTANT));
}

/** The ISO values cameras offer, in third stops from 50 to 25600 (live-fields design, rule 3). */
export const THIRD_STOP_ISOS: readonly number[] = Object.freeze([50, 64, 80, 100, 125, 160, 200, 250, 320, 400, 500, 640, 800, 1000, 1250, 1600, 2000, 2500, 3200, 4000, 5000, 6400, 8000, 10000, 12800, 16000, 20000, 25600]);

/** The third-stop ISO nearest `iso` in stops. */
export function nearestRealIso(iso: number): number {
  let best = THIRD_STOP_ISOS[0]!;
  for (const v of THIRD_STOP_ISOS) if (Math.abs(Math.log2(v / iso)) < Math.abs(Math.log2(best / iso))) best = v;
  return best;
}

/**
 * Auto for a camera: the real ISO (`nearestRealIso`, a third-stop value) nearest the one that lands a metered average luminance (`nits`) on
 * 18% grey at the camera's f-number, exposure time (s) and ND (stops), holding those (`isoForEv(meteredEv100(nits), ...)`), so the average
 * lands within 1/6 stop of grey; clamped to the ISO range with `clampedStops` saying how far off the clamp leaves the image (see
 * {@link isoForEv}). `ev100` is the EV100 the average asks for. Null when there is no reading.
 */
export function autoIso(nits: number, fNumber: number, shutterS: number, ndStops: number): { iso: number; clampedStops: number; ev100: number } | null {
  const ev100 = meteredEv100(nits);
  if (ev100 === null) return null;
  const exact = isoForEv(ev100, fNumber, shutterS, ndStops);
  return { iso: nearestRealIso(exact.iso), clampedStops: exact.clampedStops, ev100 };
}

/**
 * How a metered average luminance (`nits`) sits against 18% grey at a camera's EV100, in stops: log2(nits * cameraExposureScale(ev100) /
 * 0.18). Positive is over (brighter than mid grey), negative under.
 */
export function stopsFromMidGrey(nits: number, ev100: number): number {
  return Math.log2((nits * cameraExposureScale(ev100)) / MID_GREY);
}

/**
 * The viewer exposure that matches a camera's EV100 ("Copy to viewer"): the same value, held to the viewer's range (MIN_EV..MAX_EV;
 * `clamped` says so). Inside the range `exposureScale(ev)` equals `cameraExposureScale(ev100)`, so the two views show the scene alike.
 */
export function viewerEvFor(ev100: number): { ev: number; clamped: boolean } {
  const ev = Math.min(MAX_EV, Math.max(MIN_EV, Number.isNaN(ev100) ? 0 : ev100));
  return { ev, clamped: ev !== ev100 };
}
