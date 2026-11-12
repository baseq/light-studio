import { upIrradianceOfEquirect } from './irradiance';

/** An equirectangular environment image: linear RGBA floats, row 0 at the zenith (the top of the image). */
export type EquirectImage = { width: number; height: number; rgba: Float32Array };

/** Largest value a half-float texel holds. */
export const HALF_FLOAT_MAX = 65504;

/** Horizontal illuminance (lux, for an image in nits) that the image gives an upward-facing surface. */
export function equirectUpIrradiance(image: EquirectImage): number {
  return upIrradianceOfEquirect(image.rgba, image.width, image.height, 4);
}

const finite = (v: number) => (Number.isFinite(v) && v > 0 ? v : 0);

/**
 * The weight each channel entry of each row has in the up-irradiance (row weight times the luminance coefficient), taken from
 * `upIrradianceOfEquirect` itself so the two cannot disagree: a 1-pixel-wide image with a single 1 in one channel of row y has up-irradiance
 * 2 pi cos dTheta sin * coefficient, and a pixel of an image `width` wide has 1 / width of that. Rows at or below the horizon weigh 0.
 */
function entryWeights(width: number, height: number): Float64Array {
  const weights = new Float64Array(height * 3);
  const probe = new Float32Array(height * 3);
  for (let y = 0; y < height; y++) {
    for (let c = 0; c < 3; c++) {
      probe[y * 3 + c] = 1;
      weights[y * 3 + c] = upIrradianceOfEquirect(probe, 1, height, 3) / width;
      probe[y * 3 + c] = 0;
    }
    if (weights[y * 3] === 0 && weights[y * 3 + 1] === 0 && weights[y * 3 + 2] === 0) return weights.subarray(0, y * 3); // the horizon: the rest is below it
  }
  return weights;
}

const CLAMP_ROUNDS = 16;

/**
 * The scale that makes the image's up-irradiance 1 once its texels are clamped at the half-float maximum H, and whether anything is clamped;
 * null when that cannot be done (no light above the horizon, or even with every lit entry at H the image gives less than 1: one enormous
 * pixel in an otherwise black image).
 *
 * Without clamping the scale is 1 / E, E being the image's up-irradiance. With clamping the irradiance is piecewise linear in the scale k:
 * I(k) = sum of a * min(H, v * k) over the channel entries (value v, weight a), which with the m largest entries clamped is
 * H * A_m + k * (S - V_m) (A_m and V_m the sums of a and of a v over those m, S the sum of a v over all; S - V_m is summed directly from the
 * entries below the m largest, as a difference of large sums would lose the small term). Sorting the entries that can
 * clamp by value and trying m = 0, 1, ... finds the segment whose solution lies inside it: no iteration over the image. Only entries with
 * v * k >= H at the current lower bound k (which starts at 1 / E and only grows) are sorted; if the solution makes another entry clamp,
 * the bound is raised and the candidates collected again. That ends because each round adds an entry; the last round takes them all.
 */
export function equirectNormalisation(image: EquirectImage, upIrradiance: number = equirectUpIrradiance(image)): { scale: number; clipped: boolean } | null {
  const { width, height, rgba } = image;
  const sum = upIrradiance; // S, the up-irradiance without clamping
  if (!(sum > 0)) return null;
  let peak = 0;
  for (let i = 0; i < rgba.length; i += 4) peak = Math.max(peak, finite(rgba[i] as number), finite(rgba[i + 1] as number), finite(rgba[i + 2] as number));
  let k = 1 / sum;
  if (peak * k <= HALF_FLOAT_MAX) return { scale: k, clipped: false };

  const weights = entryWeights(width, height);
  const rows = weights.length / 3;
  let total = 0; // the sum of a over the lit entries: the most the clamped image can give is H times this
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      for (let c = 0; c < 3; c++) if (finite(rgba[i + c] as number) > 0) total += weights[y * 3 + c] as number;
    }
  }
  if (HALF_FLOAT_MAX * total < 1) return null;

  for (let round = 0; round <= CLAMP_ROUNDS; round++) {
    const threshold = round < CLAMP_ROUNDS ? HALF_FLOAT_MAX / k : 0; // the last round sorts every lit entry
    const values: number[] = [];
    const coefficients: number[] = [];
    let restPeak = 0; // the largest entry that is not a candidate
    let restSum = 0; // the weighted sum of the entries that are not candidates (they stay below H)
    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < width; x++) {
        const i = (y * width + x) * 4;
        for (let c = 0; c < 3; c++) {
          const v = finite(rgba[i + c] as number);
          if (v === 0) continue;
          if (v >= threshold) {
            values.push(v);
            coefficients.push(weights[y * 3 + c] as number);
          } else {
            restSum += (weights[y * 3 + c] as number) * v;
            if (v > restPeak) restPeak = v;
          }
        }
      }
    }
    const order = Array.from(values.keys()).sort((p, q) => (values[q] as number) - (values[p] as number));
    // The weighted sum of the entries below the m largest candidates is built from the small end, so nothing is a difference of large sums.
    const below = new Float64Array(order.length + 1);
    for (let m = order.length - 1; m >= 0; m--) {
      const e = order[m] as number;
      below[m] = (below[m + 1] as number) + (coefficients[e] as number) * (values[e] as number);
    }
    let clampedWeight = 0; // A_m
    let solved: number | null = null;
    for (let m = 0; m <= order.length && solved === null; m++) {
      if (m > 0) {
        const e = order[m - 1] as number;
        clampedWeight += coefficients[e] as number;
      }
      const open = restSum + (below[m] as number); // the weighted sum of the entries still below H
      if (!(open > 0)) continue;
      const candidate = (1 - HALF_FLOAT_MAX * clampedWeight) / open;
      const lowest = m > 0 ? HALF_FLOAT_MAX / (values[order[m - 1] as number] as number) : 0; // the m-th entry clamps from here
      const highest = m < order.length ? HALF_FLOAT_MAX / (values[order[m] as number] as number) : Infinity;
      if (candidate >= lowest * (1 - 1e-12) && candidate <= highest * (1 + 1e-12)) solved = candidate;
    }
    if (solved === null) return null; // cannot happen once HALF_FLOAT_MAX * total >= 1; refuse rather than guess
    // Exact if no entry outside the candidates clamps at this scale; otherwise raise the lower bound and collect again.
    if (restPeak * solved <= HALF_FLOAT_MAX * (1 + 1e-12)) return { scale: solved, clipped: true };
    k = Math.max(k, solved);
  }
  return null;
}

/** For each destination index, the source indices it covers and the share of each (an area filter from `from` samples to `to`). */
function areaTaps(from: number, to: number): { index: Int32Array; weight: Float64Array; start: Int32Array } {
  const ratio = from / to;
  const start = new Int32Array(to + 1);
  const index: number[] = [];
  const weight: number[] = [];
  for (let d = 0; d < to; d++) {
    start[d] = index.length;
    const lo = d * ratio;
    const hi = (d + 1) * ratio;
    for (let s = Math.floor(lo); s < Math.min(from, Math.ceil(hi)); s++) {
      const overlap = Math.min(hi, s + 1) - Math.max(lo, s);
      if (overlap > 0) {
        index.push(s);
        weight.push(overlap / ratio);
      }
    }
  }
  start[to] = index.length;
  return { index: Int32Array.from(index), weight: Float64Array.from(weight), start };
}

/**
 * The image reduced to fit within `maxWidth` by `maxHeight` (keeping its aspect, by the larger of the two ratios) with an area (box) filter:
 * each output pixel is the mean of the input area it covers, partly covered input pixels weighted by their overlap. The filter keeps each
 * region's total light, so the up-irradiance changes only by the slight regrouping of rows (re-normalise the result: see
 * `equirectNormalisation`). Non-finite and negative values count as black; alpha is 1. An image that already fits is returned as it is.
 */
export function downsampleEquirect(image: EquirectImage, maxWidth: number, maxHeight: number): EquirectImage {
  const { width, height, rgba } = image;
  if (width <= maxWidth && height <= maxHeight) return image;
  const factor = Math.max(width / maxWidth, height / maxHeight);
  const outWidth = Math.max(1, Math.min(maxWidth, Math.round(width / factor)));
  const outHeight = Math.max(1, Math.min(maxHeight, Math.round(height / factor)));

  // Horizontal pass: width -> outWidth, every input row.
  const across = areaTaps(width, outWidth);
  const rows = new Float32Array(outWidth * height * 3);
  for (let y = 0; y < height; y++) {
    for (let d = 0; d < outWidth; d++) {
      let r = 0;
      let g = 0;
      let b = 0;
      for (let t = across.start[d] as number; t < (across.start[d + 1] as number); t++) {
        const i = (y * width + (across.index[t] as number)) * 4;
        const w = across.weight[t] as number;
        r += finite(rgba[i] as number) * w;
        g += finite(rgba[i + 1] as number) * w;
        b += finite(rgba[i + 2] as number) * w;
      }
      const o = (y * outWidth + d) * 3;
      rows[o] = r;
      rows[o + 1] = g;
      rows[o + 2] = b;
    }
  }

  // Vertical pass: height -> outHeight.
  const down = areaTaps(height, outHeight);
  const out = new Float32Array(outWidth * outHeight * 4);
  for (let d = 0; d < outHeight; d++) {
    for (let x = 0; x < outWidth; x++) {
      let r = 0;
      let g = 0;
      let b = 0;
      for (let t = down.start[d] as number; t < (down.start[d + 1] as number); t++) {
        const i = ((down.index[t] as number) * outWidth + x) * 3;
        const w = down.weight[t] as number;
        r += (rows[i] as number) * w;
        g += (rows[i + 1] as number) * w;
        b += (rows[i + 2] as number) * w;
      }
      const o = (d * outWidth + x) * 4;
      out[o] = r;
      out[o + 1] = g;
      out[o + 2] = b;
      out[o + 3] = 1;
    }
  }
  return { width: outWidth, height: outHeight, rgba: out };
}
