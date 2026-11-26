/**
 * A device-pixel edge or size as the CSS-pixel value three.js's `setViewport` and `setScissor` take. three multiplies it by the pixel ratio
 * and rounds (setViewport, setScissor) or floors (setRenderTarget(null), which a shadow-map pass also calls to restore the canvas): plain
 * `px / ratio` comes back one pixel short after a floor whenever the product lands just below the integer, which happens on a few per cent
 * of edges at non-dyadic ratios (1.1, 1.75, ...). A quarter pixel more lands strictly between the integer and the next half, so both
 * rounding and flooring give `px` back exactly, for any ratio of 1 or more and any edge far beyond a screen's (unit-tested to 4000).
 */
export function cssForDevicePx(px: number, ratio: number): number {
  return (px + 0.25) / ratio
}
