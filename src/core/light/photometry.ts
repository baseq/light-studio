import type { LightNode } from "../schema/types";

/** Most lights that may cast shadows at once (each costs a shadow-map pass). */
export const MAX_SHADOW_CASTERS = 4;

const MIN_CONE_DEG = 2;
const MAX_CONE_DEG = 160;
const MIN_SIZE = 0.05;
const MAX_SIZE = 10;

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

/** Lumens, with negative, NaN and infinite values read as 0. */
function lumensOf(lumens: number): number {
  return Number.isFinite(lumens) && lumens > 0 ? lumens : 0;
}

/** NaN reads as the lower limit. */
function limited(v: number, lo: number, hi: number): number {
  return Number.isNaN(v) ? lo : clamp(v, lo, hi);
}

/**
 * Luminous intensity in candela of a spot with `lumens` spread evenly over a cone of full beam
 * angle `coneDeg`: lm / (2 pi (1 - cos(cone / 2))).
 * `coneDeg` is clamped to 2..160; lumens that are negative or not finite give 0. Always finite.
 */
export function spotCandela(lumens: number, coneDeg: number): number {
  const half = (limited(coneDeg, MIN_CONE_DEG, MAX_CONE_DEG) * Math.PI) / 360;
  return lumensOf(lumens) / (2 * Math.PI * (1 - Math.cos(half)));
}

/** Candela of a point light radiating `lumens` evenly in all directions: lm / (4 pi). Bad lumens give 0. */
export function pointCandela(lumens: number): number {
  return lumensOf(lumens) / (4 * Math.PI);
}

/**
 * Luminance in nits of a diffuse (Lambertian) rectangular soft box: lm / (pi * width * height).
 * `width` and `height` (metres) are clamped to 0.05..10; bad lumens give 0. Always finite.
 */
export function softboxNits(
  lumens: number,
  width: number,
  height: number,
): number {
  const w = limited(width, MIN_SIZE, MAX_SIZE);
  const h = limited(height, MIN_SIZE, MAX_SIZE);
  return lumensOf(lumens) / (Math.PI * w * h);
}

/**
 * Ids of the lights that get a shadow map: enabled, visible, castShadow, and not a soft box
 * (area lights cast none). `lights` are already resolved for the active shot, in document order;
 * the first MAX_SHADOW_CASTERS qualifying lights win.
 */
export function shadowCasterIds(lights: readonly LightNode[]): string[] {
  const ids: string[] = [];
  for (const l of lights) {
    if (ids.length >= MAX_SHADOW_CASTERS) break;
    if (l.enabled && l.visible && l.castShadow && l.lightType !== "softbox")
      ids.push(l.id);
  }
  return ids;
}
