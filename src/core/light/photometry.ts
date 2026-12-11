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
 * On-axis luminous intensity in candela of a spot whose total flux through the beam, as rendered, is `lumens`.
 * three.js holds full intensity inside half * (1 - penumbra) and fades with smoothstep(cos(half), cos(half * (1 - penumbra)), cos(theta))
 * to zero at the half angle (WebGLLights.js `coneCos`/`penumbraCos`, `getSpotAttenuation` in lights_pars_begin). Integrating that
 * profile over the cone gives the effective solid angle exactly: 2 pi ((1 - cosP) + (cosP - cosHalf) / 2), where cosP = cos(half * (1 - penumbra)),
 * because the integral of smoothstep over cosine is half the interval. Penumbra 0 is the hard cone, 2 pi (1 - cosHalf).
 * `coneDeg` is clamped to 2..160 and `penumbra` to 0..1 (NaN reads as 0); lumens that are negative or not finite give 0. Always finite.
 */
export function spotCandela(
  lumens: number,
  coneDeg: number,
  penumbra: number,
): number {
  const half = (limited(coneDeg, MIN_CONE_DEG, MAX_CONE_DEG) * Math.PI) / 360;
  const p = limited(penumbra, 0, 1);
  const cosHalf = Math.cos(half);
  const solidAngle =
    p === 0
      ? 2 * Math.PI * (1 - cosHalf)
      : 2 * Math.PI * (1 - Math.cos(half * (1 - p)) + (Math.cos(half * (1 - p)) - cosHalf) / 2);
  return lumensOf(lumens) / solidAngle;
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
 * Ids of the lights that get a shadow map: enabled, visible, castShadow, and not a panel
 * (area lights cast none; a lamp with a soft box casts through its hidden shadow spot, src/engine/LightObject.tsx). `lights` are already resolved for the active shot, in document order;
 * the first MAX_SHADOW_CASTERS qualifying lights win.
 */
export function shadowCasterIds(lights: readonly LightNode[]): string[] {
  const ids: string[] = [];
  for (const l of lights) {
    if (ids.length >= MAX_SHADOW_CASTERS) break;
    if (l.enabled && l.visible && l.castShadow && l.lightType !== "panel")
      ids.push(l.id);
  }
  return ids;
}
