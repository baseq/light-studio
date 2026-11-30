import type { Vec3 } from '../schema/types';

export const TRANSLATE_STEPS = [0.01, 0.05, 0.1, 0.25, 0.5, 1] as const; // metres
export const DEFAULT_TRANSLATE_STEP = 0.1;
export const ROTATE_STEPS_DEG = [1, 5, 15, 45, 90] as const;
export const DEFAULT_ROTATE_STEP_DEG = 15;
export const SCALE_STEP = 0.1;
export const MIN_SCALE = 0.001;

/** Nearest multiple of `step`, free of float noise. Exact halves round up. */
export function snapScalar(value: number, step: number): number {
  if (!(step > 0) || !Number.isFinite(step)) throw new RangeError(`Invalid snap step: ${step}`);
  // Trim quotient noise first so 0.15 / 0.1 (1.4999999999999998) still counts as the half.
  const steps = Math.round(Math.round((value / step) * 1e9) / 1e9);
  const snapped = Math.round(steps * step * 1e6) / 1e6;
  return snapped === 0 ? 0 : snapped; // never return -0
}

export function snapVec3(v: Vec3, step: number): Vec3 {
  return { x: snapScalar(v.x, step), y: snapScalar(v.y, step), z: snapScalar(v.z, step) };
}

export function degToRad(deg: number): number {
  return (deg * Math.PI) / 180;
}
