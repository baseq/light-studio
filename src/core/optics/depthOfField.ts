import { blurCircleMm, minFocusM } from './lens'

/** What the depth of field of a camera view depends on: the lens (mm), its f-number, the focus distance (m) and the sensor width (mm). */
export type DofLens = { focalLength: number; fNumber: number; focusDistance: number; sensorWidth: number }

/**
 * The blur circle of a point at infinity, in mm on the sensor: the limit of `blurCircleMm` as the object distance grows,
 * `f^2 / (N * (s - f))` with s the focus distance in mm, clamped to at least `minFocusM(f)` as in `blurCircleMm`.
 */
export function blurCircleAtInfinityMm(focalLength: number, fNumber: number, focusM: number): number {
  const f = focalLength
  const s = Math.max(focusM, minFocusM(f)) * 1000
  return (f * f) / (fNumber * (s - f))
}

/**
 * The blur circle's diameter in pixels of an image `imageWidthPx` wide, for a point `objectM` metres from the lens along its axis:
 * `blurCircleMm / sensorWidth * imageWidthPx`, negative in front of the focus (the clamped focus distance), 0 at it. Infinity gives the limit.
 */
export function blurCirclePx(lens: DofLens, objectM: number, imageWidthPx: number): number {
  const { focalLength: f, fNumber: n, focusDistance, sensorWidth } = lens
  const mm = objectM === Infinity ? blurCircleAtInfinityMm(f, n, focusDistance) : blurCircleMm(f, n, focusDistance, objectM)
  const focus = Math.max(focusDistance, minFocusM(f))
  const sign = objectM < focus ? -1 : 1
  return (sign * mm * imageWidthPx) / sensorWidth
}

/**
 * The most a blur circle is drawn, in pixels: `fraction` of the image width, at least 8 px. Larger circles are drawn at this size (an
 * accuracy limit, reported to the user: see docs/known-limitations.md).
 */
export function maxBlurDiameterPx(imageWidthPx: number, fraction: number): number {
  return Math.max(8, fraction * imageWidthPx)
}

/**
 * The largest blur circle (pixels, unsigned) anything at or beyond `nearestM` metres can have. The blur circle grows monotonically away from
 * the focus on each side, so it is the larger of the circle at `nearestM` (when that is in front of the focus) and the circle at infinity.
 */
export function largestBlurCirclePx(lens: DofLens, nearestM: number, imageWidthPx: number): number {
  const far = blurCirclePx(lens, Infinity, imageWidthPx)
  const near = Math.abs(blurCirclePx(lens, nearestM, imageWidthPx))
  return Math.max(far, near)
}
