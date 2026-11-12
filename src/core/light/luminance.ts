/** Rec. 709 luminance weights for linear RGB: luminance = 0.2126 r + 0.7152 g + 0.0722 b. The one place these numbers live. */
export const REC709_LUMINANCE = [0.2126, 0.7152, 0.0722] as const;

/** Rec. 709 luminance of a linear RGB triple; a non-finite result counts as 0. */
export function luminanceOf(r: number, g: number, b: number): number {
  const l = REC709_LUMINANCE[0] * r + REC709_LUMINANCE[1] * g + REC709_LUMINANCE[2] * b;
  return Number.isFinite(l) ? l : 0;
}
