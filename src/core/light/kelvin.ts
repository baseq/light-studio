import { luminanceOf } from "./luminance";

/**
 * Colour temperature to linear sRGB.
 *
 * The chromaticity of a black-body (Planckian) radiator is taken from the cubic approximation of
 * Kim, Y. S., Cho, B. H., Kim, M. S., et al. (2002), "Design of Advanced Color Temperature Control
 * System for HDTV Applications", Journal of the Korean Physical Society 41(6), 865-871:
 *
 *   x_c(T), with u = 1 / T (T in kelvin):
 *     1667 K <= T <= 4000 K:   -0.2661239e9 u^3 - 0.2343589e6 u^2 + 0.8776956e3 u + 0.179910
 *     4000 K <  T <= 25000 K:  -3.0258469e9 u^3 + 2.1070379e6 u^2 + 0.2226347e3 u + 0.240390
 *   y_c(x_c):
 *     1667 K <= T <= 2222 K:   -1.1063814 x^3 - 1.34811020 x^2 + 2.18555832 x - 0.20219683
 *     2222 K <  T <= 4000 K:   -0.9549476 x^3 - 1.37418593 x^2 + 2.09137015 x - 0.16748867
 *     4000 K <  T <= 25000 K:   3.0817580 x^3 - 5.87338670 x^2 + 3.75112997 x - 0.37001483
 *
 * The app only uses 2000 K to 10000 K, inside every validity range above.
 */

export const MIN_KELVIN = 2000;
export const MAX_KELVIN = 10000;

export type LinearRgb = { r: number; g: number; b: number };

function clampKelvin(kelvin: number): number {
  if (Number.isNaN(kelvin)) return 6500; // neutral daylight white
  return Math.min(MAX_KELVIN, Math.max(MIN_KELVIN, kelvin));
}

/**
 * CIE 1931 xy chromaticity of a black-body radiator at `kelvin` (Kim et al. 2002).
 * Out-of-range input is clamped to 2000..10000 K; NaN is treated as 6500 K. Never throws.
 */
export function kelvinToXy(kelvin: number): { x: number; y: number } {
  const t = clampKelvin(kelvin);
  const u = 1 / t;
  const u2 = u * u;
  const u3 = u2 * u;
  const x =
    t <= 4000
      ? -0.2661239e9 * u3 - 0.2343589e6 * u2 + 0.8776956e3 * u + 0.17991
      : -3.0258469e9 * u3 + 2.1070379e6 * u2 + 0.2226347e3 * u + 0.24039;
  const x2 = x * x;
  const x3 = x2 * x;
  const y =
    t <= 2222
      ? -1.1063814 * x3 - 1.3481102 * x2 + 2.18555832 * x - 0.20219683
      : t <= 4000
        ? -0.9549476 * x3 - 1.37418593 * x2 + 2.09137015 * x - 0.16748867
        : 3.081758 * x3 - 5.8733867 * x2 + 3.75112997 * x - 0.37001483;
  return { x, y };
}

/**
 * Linear sRGB (D65, Rec. 709 primaries) colour of a black-body at `kelvin`, scaled so the largest
 * channel is 1 (a colour tint, not a brightness). Negative channels are clamped to 0.
 * Input is clamped to 2000..10000 K (NaN is treated as 6500 K); the result is always finite, in 0..1.
 */
export function kelvinToLinearRgb(kelvin: number): LinearRgb {
  const { x, y } = kelvinToXy(kelvin);
  // xyY with Y = 1 to XYZ.
  const X = x / y;
  const Y = 1;
  const Z = (1 - x - y) / y;
  // XYZ to linear sRGB (D65).
  const r = Math.max(0, 3.2404542 * X - 1.5371385 * Y - 0.4985314 * Z);
  const g = Math.max(0, -0.969266 * X + 1.8760108 * Y + 0.041556 * Z);
  const b = Math.max(0, 0.0556434 * X - 0.2040259 * Y + 1.0572252 * Z);
  const m = Math.max(r, g, b);
  return { r: r / m, g: g / m, b: b / m };
}

/**
 * The colour to give a light so that its stated lux or lumens are its photometric output at any temperature:
 * `kelvinToLinearRgb` divided by its Rec. 709 luminance (0.2126 r + 0.7152 g + 0.0722 b), so the result has
 * a luminance of exactly 1. Channels may exceed 1 (2000 K red is about 2.5).
 */
export function kelvinToLightRgb(kelvin: number): LinearRgb {
  const c = kelvinToLinearRgb(kelvin);
  const y = luminanceOf(c.r, c.g, c.b);
  return { r: c.r / y, g: c.g / y, b: c.b / y };
}
