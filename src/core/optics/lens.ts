const RAD_TO_DEG = 180 / Math.PI;
/** The smallest object distance the blur circle is evaluated at: 1 mm. */
const MIN_OBJECT_MM = 1;

/** Field of view in degrees across one sensor dimension: `2 * atan(sensorDimension / (2 * focalLength))`, both in mm. */
function fovDeg(sensorDimension: number, focalLength: number): number {
  return 2 * Math.atan(sensorDimension / (2 * focalLength)) * RAD_TO_DEG;
}

/** Horizontal field of view in degrees: `2 * atan(sensorWidth / (2 * focalLength))`, sensor width and focal length in mm. */
export function horizontalFovDeg(sensorWidth: number, focalLength: number): number {
  return fovDeg(sensorWidth, focalLength);
}

/** Vertical field of view in degrees: `2 * atan(sensorHeight / (2 * focalLength))`, sensor height and focal length in mm. */
export function verticalFovDeg(sensorHeight: number, focalLength: number): number {
  return fovDeg(sensorHeight, focalLength);
}

/** Circle of confusion in mm: the sensor diagonal (mm) / 1500. */
export function circleOfConfusion(sensorWidth: number, sensorHeight: number): number {
  return Math.hypot(sensorWidth, sensorHeight) / 1500;
}

/** Hyperfocal distance in metres: `H = f^2 / (N * c) + f` in mm, divided by 1000. Focal length f and circle of confusion c in mm, f-number N. */
export function hyperfocalM(focalLength: number, fNumber: number, coc: number): number {
  return hyperfocalMm(focalLength, fNumber, coc) / 1000;
}

function hyperfocalMm(f: number, n: number, coc: number): number {
  return (f * f) / (n * coc) + f;
}

/**
 * Near and far limits of acceptable focus in metres, for focus distance `focusM` (metres, from the lens).
 * With H the hyperfocal distance and s the focus distance, both in mm:
 * near = `s * (H - f) / (H + s - 2 * f)`; far = `s * (H - f) / (H - s)` when `s < H`, otherwise Infinity.
 * The focus distance is clamped to at least `minFocusM(f)`, as for the blur circle, so that s >= f and near never lies beyond the focus.
 */
export function focusLimitsM(
  focalLength: number,
  fNumber: number,
  coc: number,
  focusM: number,
): { nearM: number; farM: number } {
  const f = focalLength;
  const h = hyperfocalMm(f, fNumber, coc);
  const s = Math.max(focusM, minFocusM(f)) * 1000;
  const nearMm = (s * (h - f)) / (h + s - 2 * f);
  const farMm = s < h ? (s * (h - f)) / (h - s) : Infinity;
  return { nearM: nearMm / 1000, farM: farMm / 1000 };
}

/** The closest focus distance the lens model allows, in metres: `1.2 * f / 1000` for focal length f in mm. */
export function minFocusM(focalLength: number): number {
  return (1.2 * focalLength) / 1000;
}

/**
 * Diameter in mm, on the sensor, of the blur circle of a point at `objectM` metres when the lens is focused at `focusM` metres:
 * `f^2 * |d - s| / (N * d * (s - f))` with d the object distance and s the focus distance in mm, f the focal length in mm, N the f-number.
 * The focus is clamped to at least `minFocusM(f)` (so s - f stays positive) and the object distance to at least 1 mm (so d stays positive).
 */
export function blurCircleMm(focalLength: number, fNumber: number, focusM: number, objectM: number): number {
  const f = focalLength;
  const s = Math.max(focusM, minFocusM(f)) * 1000;
  const d = Math.max(objectM * 1000, MIN_OBJECT_MM);
  return (f * f * Math.abs(d - s)) / (fNumber * d * (s - f));
}
