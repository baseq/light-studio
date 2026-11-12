/** Rec. 709 luminance weights for linear RGB: luminance = 0.2126 r + 0.7152 g + 0.0722 b. The one place these numbers live. */
export const REC709_LUMINANCE = [0.2126, 0.7152, 0.0722] as const;

/** Rec. 709 luminance of a linear RGB triple; a non-finite result counts as 0. */
export function luminanceOf(r: number, g: number, b: number): number {
  const l = REC709_LUMINANCE[0] * r + REC709_LUMINANCE[1] * g + REC709_LUMINANCE[2] * b;
  return Number.isFinite(l) ? l : 0;
}

/**
 * Mean luminance of the covered pixels of an RGBA frame: those whose alpha is above one half (a render target cleared to alpha 0, where scene
 * geometry and an image background write alpha 1). Uncovered pixels (empty space against a plain background) are left out rather than counted
 * as black. Null when no pixel is covered. Non-finite pixels count as luminance 0.
 */
export function averageCoveredLuminance(rgba: Float32Array): number | null {
  let sum = 0;
  let covered = 0;
  for (let i = 0; i + 3 < rgba.length; i += 4) {
    if (!((rgba[i + 3] as number) > 0.5)) continue;
    sum += luminanceOf(rgba[i] as number, rgba[i + 1] as number, rgba[i + 2] as number);
    covered++;
  }
  return covered === 0 ? null : sum / covered;
}
