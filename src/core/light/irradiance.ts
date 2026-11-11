/**
 * Irradiance on an upward-facing horizontal surface from an equirectangular environment image
 * (row 0 at the zenith, rows spanning polar angle 0..pi): the sum over upper-hemisphere pixels of
 * luminance * cos(polar) * solidAngle, with luminance 0.2126 r + 0.7152 g + 0.0722 b (alpha is
 * ignored), polar the angle from the zenith at the pixel centre, and solid angle
 * (2 pi / width) * (pi / height) * sin(polar).
 *
 * A uniform sky of luminance L gives pi * L. Returns 0 for a non-positive or non-integer size or
 * a buffer shorter than width * height * channels; non-finite pixel values count as black. The
 * result is always finite.
 */
export function upIrradianceOfEquirect(
  rgb: Float32Array,
  width: number,
  height: number,
  channels: 3 | 4,
): number {
  if (
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width <= 0 ||
    height <= 0
  )
    return 0;
  if (rgb.length < width * height * channels) return 0;
  const dTheta = Math.PI / height;
  const dPhi = (2 * Math.PI) / width;
  let total = 0;
  for (let y = 0; y < height; y++) {
    const polar = (y + 0.5) * dTheta;
    const cos = Math.cos(polar);
    if (cos <= 0) break; // the rest is at or below the horizon
    const weight = cos * dPhi * dTheta * Math.sin(polar);
    let rowLuminance = 0;
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * channels;
      const l =
        0.2126 * (rgb[i] as number) +
        0.7152 * (rgb[i + 1] as number) +
        0.0722 * (rgb[i + 2] as number);
      if (Number.isFinite(l)) rowLuminance += l;
    }
    total += rowLuminance * weight;
  }
  return Number.isFinite(total) ? total : 0;
}
