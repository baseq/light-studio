/**
 * GLSL of the camera view's depth of field (see dof.ts for the passes and why they are built this way). Every pass draws one full-screen
 * triangle into its own target.
 *
 * Three resolutions: the image (the camera view's render target), the working image (the image scaled to fit the memory budget, at most
 * the image; blur circles in its pixels), and the gather output (the working image, or half of it at Medium and Low quality).
 */

/** Size of a tile, in pixels of the image it tiles (16 by 16). */
export const TILE = 16

/** The furthest the tile maximum is dilated, in tiles: covers a blur radius of TILE * MAX_DILATE working px. */
export const MAX_DILATE = 12

/** A blur circle below this diameter (px) is in focus: such a pixel is passed through unchanged. */
export const IN_FOCUS_PX = 1

/** Half float's largest value: what a clipped (or non-finite) stored channel is taken as, times its coverage. */
export const HALF_MAX = 65504

/** Levels of the prefiltered far sources: blocks of 2, 4, 8, 16, 32 and 64 working pixels. */
export const PREFILTER_LEVELS = 6

export const FULLSCREEN_VERTEX = /* glsl */ `
void main() {
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`

/**
 * The vertex shader of every pass after the change test. `gate` (one texel) says whether anything in the image or its depth changed since
 * the last run (or there is no usable last run). When nothing did, every pass would compute exactly what it computed then (same inputs,
 * same settings, and a sample pattern that depends on the pixel's position alone), so its triangle collapses to a point: no fragment runs
 * and its target keeps the last run's values. The decision is made on the GPU, without reading anything back. This is not accumulation: the
 * result is the same as computing it again.
 */
export const GATED_VERTEX = /* glsl */ `
uniform highp sampler2D gate;
void main() {
  bool changed = texelFetch(gate, ivec2(0), 0).r > 0.0;
  gl_Position = changed ? vec4(position.xy, 0.0, 1.0) : vec4(0.0, 0.0, 0.0, 1.0);
}
`

/**
 * The thin-lens blur circle (diameter, mm on the sensor) of `blurCircleMm` in src/core/optics/lens.ts, with the same clamps: focus at least
 * 1.2 f, object distance at least 1 mm. A depth of infinity (isinf, or any depth beyond 1e30 m; INFINITE_M is how the passes write it,
 * since a division by zero is undefined in GLSL ES) gives the limit f^2 / (N (s - f)). Signed in pixels of an image imageWidthPx wide:
 * negative in front of the (clamped) focus, at most maxDiameterPx. The one implementation in GLSL: the passes and the test probe use it.
 */
export const BLUR_CIRCLE_GLSL = /* glsl */ `
uniform float focalLengthMm;
uniform float fNumber;
uniform float focusM;
uniform float sensorWidthMm;
uniform float imageWidthPx;
uniform float maxDiameterPx;

const float INFINITE_M = 1e38;

float blurCirclePx(float objectM) {
  float f = focalLengthMm;
  float s = max(focusM, 1.2 * f / 1000.0) * 1000.0;
  float mm;
  if (isinf(objectM) || objectM > 1e30) {
    mm = f * f / (fNumber * (s - f));
  } else {
    float d = max(objectM * 1000.0, 1.0);
    mm = f * f * abs(d - s) / (fNumber * d * (s - f));
  }
  float px = mm / sensorWidthMm * imageWidthPx;
  float sgn = (isinf(objectM) || objectM * 1000.0 >= s) ? 1.0 : -1.0;
  return sgn * min(px, maxDiameterPx);
}
`

/** View-space distance along the axis (m) from a window depth (perspective projection with the camera's near and far planes). */
export const VIEW_DEPTH_GLSL = /* glsl */ `
uniform float near;
uniform float far;
// With u = 1 - w (exact in float for w in [0.5, 1]): z = far / (1 + u (far - near) / near), which keeps its precision at a distance.
// Window depth 1 (nothing drawn: sky, or empty) is at infinity.
float viewDepth(float w) {
  if (w >= 1.0) return INFINITE_M;
  float u = 1.0 - w;
  return far / (1.0 + u * (far - near) / near);
}
`

/**
 * Reads a stored pixel of the linear image as something a blur can average: premultiplied colour and coverage, finite. Coverage is held to
 * 0..1 (a NaN coverage counts as 1). A non-finite channel (an overflow) becomes half float's maximum times the coverage, so an unblurred
 * clipped pixel is still clipped for the present pass (imageClipped compares with CLIP_LEVEL times coverage), and an Inf never meets a 0.
 */
export const SANITIZE_GLSL = /* glsl */ `
vec4 sanitize(vec4 t) {
  float a = isnan(t.a) ? 1.0 : clamp(t.a, 0.0, 1.0);
  float top = ${HALF_MAX.toFixed(1)} * (a > 0.0 ? a : 1.0);
  vec3 c = t.rgb;
  c.r = (isnan(c.r) || isinf(c.r)) ? top : min(c.r, ${HALF_MAX.toFixed(1)});
  c.g = (isnan(c.g) || isinf(c.g)) ? top : min(c.g, ${HALF_MAX.toFixed(1)});
  c.b = (isnan(c.b) || isinf(c.b)) ? top : min(c.b, ${HALF_MAX.toFixed(1)});
  return vec4(max(c, vec3(0.0)), a);
}
`

/**
 * Change test, per tile of the image: two 32-bit hashes over the stored bits of every colour channel and the depth of each of its pixels
 * (src/core/view/tileHash.ts is the reference this mirrors step for step: each word folded onto itself, then FNV-style, then lowbias32 at
 * the end). Each step is a bijection of the running hash for a fixed word and of the word for a fixed hash: a change of any single stored
 * word (one ulp of one channel of one pixel) always changes both hashes, and the zero low bits of a half float widened to float32 still
 * reach every bit. Several changes at once collide only by
 * chance: about one in 2^64 with float targets (both words written as 16-bit pieces), one in 2^44 with half-float ones (h1 and 12 bits of
 * h2, as 11-bit pieces, exact in half float); a collision shows the last result until the next change.
 */
export const HASH_FRAGMENT = /* glsl */ `
precision highp float;
precision highp int;
uniform highp sampler2D image;
uniform highp sampler2D depthTexture;
uniform int tile;
/** lowbias32: an invertible 32-bit mix. */
uint mix32(uint x) {
  x ^= x >> 16u;
  x *= 0x7feb352du;
  x ^= x >> 15u;
  x *= 0x846ca68bu;
  x ^= x >> 16u;
  return x;
}
void main() {
  ivec2 size = textureSize(image, 0);
  ivec2 origin = ivec2(gl_FragCoord.xy) * tile;
  uint h1 = 2166136261u;
  uint h2 = 3735928559u;
  for (int y = 0; y < tile; y++) {
    for (int x = 0; x < tile; x++) {
      ivec2 q = origin + ivec2(x, y);
      if (q.x >= size.x || q.y >= size.y) continue;
      uvec4 c = floatBitsToUint(texelFetch(image, q, 0));
      uint d = floatBitsToUint(texelFetch(depthTexture, q, 0).r);
      uvec4 f1 = c ^ (c >> 16u);
      uvec4 f2 = c ^ (c >> 13u);
      h1 = (h1 ^ f1.r) * 16777619u; h2 = (h2 ^ f2.r) * 0x85ebca77u;
      h1 = (h1 ^ f1.g) * 16777619u; h2 = (h2 ^ f2.g) * 0x85ebca77u;
      h1 = (h1 ^ f1.b) * 16777619u; h2 = (h2 ^ f2.b) * 0x85ebca77u;
      h1 = (h1 ^ f1.a) * 16777619u; h2 = (h2 ^ f2.a) * 0x85ebca77u;
      h1 = (h1 ^ d ^ (d >> 16u)) * 16777619u; h2 = (h2 ^ d ^ (d >> 13u)) * 0x85ebca77u;
    }
  }
  h1 = mix32(h1);
  h2 = mix32(h2);
#ifdef WIDE
  gl_FragColor = vec4(float(h1 & 65535u), float(h1 >> 16u), float(h2 & 65535u), float(h2 >> 16u));
#else
  gl_FragColor = vec4(float(h1 & 2047u), float((h1 >> 11u) & 2047u), float((h1 >> 22u) | ((h2 & 1u) << 10u)), float((h2 >> 1u) & 2047u));
#endif
}
`

/** Change reduction, one row of tiles per output pixel: 1 when any of its tiles' hashes differs from the last run's, or history is 0. */
export const ROWS_FRAGMENT = /* glsl */ `
precision highp float;
uniform highp sampler2D now;
uniform highp sampler2D before;
uniform int history;
void main() {
  ivec2 size = textureSize(now, 0);
  int y = int(gl_FragCoord.y);
  float changed = history == 0 ? 1.0 : 0.0;
  for (int x = 0; x < size.x; x++) {
    if (changed > 0.0) break;
    if (texelFetch(now, ivec2(x, y), 0) != texelFetch(before, ivec2(x, y), 0)) changed = 1.0;
  }
  gl_FragColor = vec4(changed, 0.0, 0.0, 1.0);
}
`

/** Change reduction to one texel: 1 when any row changed. */
export const GATE_FRAGMENT = /* glsl */ `
precision highp float;
uniform highp sampler2D rows;
void main() {
  ivec2 size = textureSize(rows, 0);
  float changed = 0.0;
  for (int y = 0; y < size.y; y++) {
    if (changed > 0.0) break;
    changed = max(changed, texelFetch(rows, ivec2(0, y), 0).r);
  }
  gl_FragColor = vec4(changed, 0.0, 0.0, 1.0);
}
`

/**
 * The working colour: the image, sanitised, averaged over the area each working pixel covers (an exact box filter: each image pixel weighted
 * by its overlap). At a working scale of 1 it is the image itself, pixel for pixel.
 *
 * Below a working scale of 1 (`separate` 1) a working pixel that covers both blurred image pixels and pixels in focus (by the in-focus mask,
 * drawn first: its 3 by 3 nearest depth counts a multisampled silhouette pixel as in focus) is the blurred ones' average alone: the pixels in
 * focus are drawn from the image itself, and the far layer, read with linear filtering between working pixels, must not carry them out over
 * the blurred background as a halo.
 */
export const PREP_COLOUR_FRAGMENT = /* glsl */ `
precision highp float;
uniform highp sampler2D image;
uniform sampler2D focusMask;
/** Image pixels per working pixel (1 / the working scale), in x and y. */
uniform vec2 ratio;
uniform int separate;
${SANITIZE_GLSL}
void main() {
  ivec2 size = textureSize(image, 0);
  vec2 lo = floor(gl_FragCoord.xy) * ratio;
  vec2 hi = lo + ratio;
  ivec2 a = ivec2(floor(lo));
  ivec2 b = min(ivec2(ceil(hi)) - 1, size - 1);
  vec4 sum = vec4(0.0);
  float weight = 0.0;
  vec4 blurredSum = vec4(0.0);
  float blurredWeight = 0.0;
  for (int y = a.y; y <= b.y; y++) {
    float wy = min(hi.y, float(y + 1)) - max(lo.y, float(y));
    for (int x = a.x; x <= b.x; x++) {
      float w = wy * (min(hi.x, float(x + 1)) - max(lo.x, float(x)));
      vec4 v = w * sanitize(texelFetch(image, ivec2(x, y), 0));
      sum += v;
      weight += w;
      if (separate == 1 && texelFetch(focusMask, ivec2(x, y), 0).r > 0.0) {
        blurredSum += v;
        blurredWeight += w;
      }
    }
  }
  gl_FragColor = blurredWeight > 0.0 ? blurredSum / blurredWeight : sum / weight;
}
`

/**
 * The working blur circles: per working pixel, the signed blur-circle diameter in working pixels. The depth is the nearest over the image
 * pixels the working pixel covers and one more on each side (at a working scale of 1, the 3 by 3 neighbourhood): a silhouette pixel's colour
 * is a multisampled mix of the object and what is behind it, while the depth buffer holds one sample; taking the nearer depth treats every
 * such mixed pixel as the object (in focus, it stays sharp and is never spread over a blurred background as a halo).
 *
 * Below a working scale of 1 (`separate` 1), where the mask draws what is in focus from the image, a working pixel that covers any blurred
 * image pixel (by the mask) takes the nearest depth of the blurred ones (its colour is theirs alone, as the working colour's): pixels in
 * focus are left out of the working image wherever it has something blurred to show.
 */
export const PREP_COC_FRAGMENT = /* glsl */ `
precision highp float;
uniform highp sampler2D depthTexture;
uniform sampler2D focusMask;
uniform vec2 ratio;
/** The working scale: working pixels per image pixel. */
uniform float workingScale;
uniform int separate;
${BLUR_CIRCLE_GLSL}
${VIEW_DEPTH_GLSL}
void main() {
  ivec2 size = textureSize(depthTexture, 0);
  vec2 lo = floor(gl_FragCoord.xy) * ratio;
  ivec2 inA = ivec2(floor(lo));
  ivec2 inB = min(ivec2(ceil(lo + ratio)) - 1, size - 1);
  ivec2 a = max(inA - 1, ivec2(0));
  ivec2 b = min(inB + 1, size - 1);
  float w = 1.0;
  float wBlurred = 1.0;
  bool blurredInside = false;
  for (int y = a.y; y <= b.y; y++) {
    for (int x = a.x; x <= b.x; x++) {
      ivec2 q = ivec2(x, y);
      float d = texelFetch(depthTexture, q, 0).r;
      w = min(w, d);
      if (separate == 1 && texelFetch(focusMask, q, 0).r > 0.0) {
        wBlurred = min(wBlurred, d);
        if (all(greaterThanEqual(q, inA)) && all(lessThanEqual(q, inB))) blurredInside = true;
      }
    }
  }
  gl_FragColor = vec4(blurCirclePx(viewDepth(blurredInside ? wBlurred : w)) * workingScale, 0.0, 0.0, 1.0);
}
`

/**
 * The in-focus mask, at the image's own resolution: how much of the gathered far layer each image pixel takes (0 under IN_FOCUS_PX, then up
 * to 1 at 2 px). A pixel in focus is drawn from the image itself, exactly as rendered, whatever the working image's resolution. Its blur
 * circle comes from the nearest depth of its 3 by 3 neighbourhood, as the working blur circles do.
 */
export const MASK_FRAGMENT = /* glsl */ `
precision highp float;
uniform highp sampler2D depthTexture;
${BLUR_CIRCLE_GLSL}
${VIEW_DEPTH_GLSL}
void main() {
  ivec2 size = textureSize(depthTexture, 0);
  ivec2 p = ivec2(gl_FragCoord.xy);
  float w = 1.0;
  for (int y = -1; y <= 1; y++) {
    for (int x = -1; x <= 1; x++) w = min(w, texelFetch(depthTexture, clamp(p + ivec2(x, y), ivec2(0), size - 1), 0).r);
  }
  float c = abs(blurCirclePx(viewDepth(w)));
  gl_FragColor = vec4(clamp(c - ${IN_FOCUS_PX.toFixed(1)}, 0.0, 1.0), 0.0, 0.0, 1.0);
}
`

/**
 * Tile pass, over the working image: for each TILE by TILE block, the largest near-layer blur radius (px) and the largest coverage (0 where
 * nothing at all is drawn: a plain background's sky, which no gather needs to blur).
 */
export const TILE_FRAGMENT = /* glsl */ `
precision highp float;
uniform highp sampler2D coc;
uniform highp sampler2D image;
uniform int tile;
void main() {
  ivec2 size = textureSize(coc, 0);
  ivec2 origin = ivec2(gl_FragCoord.xy) * tile;
  float r = 0.0;
  float covered = 0.0;
  for (int y = 0; y < tile; y++) {
    for (int x = 0; x < tile; x++) {
      ivec2 q = origin + ivec2(x, y);
      if (q.x >= size.x || q.y >= size.y) continue;
      r = max(r, -texelFetch(coc, q, 0).r * 0.5);
      if (texelFetch(image, q, 0) != vec4(0.0)) covered = 1.0;
    }
  }
  gl_FragColor = vec4(r, covered, 0.0, 1.0);
}
`

/**
 * Dilation pass: each tile takes the largest near radius and coverage of the tiles within reach tiles, so a near source can reach every
 * pixel it covers, and a tile whose neighbourhood holds nothing drawn is known to be empty for every gather.
 */
export const DILATE_FRAGMENT = /* glsl */ `
precision highp float;
uniform highp sampler2D tiles;
uniform int reach;
void main() {
  ivec2 size = textureSize(tiles, 0);
  ivec2 p = ivec2(gl_FragCoord.xy);
  vec2 r = vec2(0.0);
  for (int y = -reach; y <= reach; y++) {
    for (int x = -reach; x <= reach; x++) {
      ivec2 q = p + ivec2(x, y);
      if (q.x >= 0 && q.y >= 0 && q.x < size.x && q.y < size.y) r = max(r, texelFetch(tiles, q, 0).rg);
    }
  }
  gl_FragColor = vec4(r, 0.0, 1.0);
}
`

/**
 * Prefilter, one level, straight from the working image: each texel is the average over its block (2^level working pixels a side; at the
 * right and top edges, the part of it inside the image) of the far sources blurred at least that much, premultiplied by their share of the
 * block; that share; and the smallest and largest blur circle among them. Read with linear filtering at any position, the ratio of the
 * first two is the local colour of such sources, continuous across blocks. A sharp or near source is never in it, and a reader uses it only
 * where the sources in it are at its own depth (their blur circles' range around its own), so sources at different depths are never mixed.
 * Two outputs, drawn by two programs (COLOUR defined or not).
 */
export const PREFILTER_FRAGMENT = /* glsl */ `
precision highp float;
uniform highp sampler2D image;
uniform highp sampler2D coc;
uniform int block;
void main() {
  ivec2 size = textureSize(coc, 0);
  ivec2 origin = ivec2(gl_FragCoord.xy) * block;
  vec4 colour = vec4(0.0);
  float share = 0.0;
  float area = 0.0;
  float lowest = 1e30;
  float highest = -1e30;
  float threshold = float(block);
  for (int y = 0; y < block; y++) {
    for (int x = 0; x < block; x++) {
      ivec2 q = origin + ivec2(x, y);
      if (q.x >= size.x || q.y >= size.y) continue;
      area += 1.0;
      float c = texelFetch(coc, q, 0).r;
      if (c < threshold) continue;
#ifdef COLOUR
      colour += texelFetch(image, q, 0);
#endif
      share += 1.0;
      lowest = min(lowest, c);
      highest = max(highest, c);
    }
  }
#ifdef COLOUR
  gl_FragColor = colour / area;
#else
  gl_FragColor = share > 0.0 ? vec4(share / area, lowest, highest, 1.0) : vec4(0.0);
#endif
}
`

/**
 * Shared by the gathers: the sample pattern, the pixel this output pixel stands for, and how sources are layered for it. The pattern is a
 * Vogel (golden-angle) spiral of up to SAMPLES points filling the unit disc evenly, turned per pixel by a hash of the pixel's position
 * (nothing else): undersampling shows as fine noise, not rings, and every frame of a still scene is identical.
 */
const GATHER_COMMON = /* glsl */ `
precision highp float;
uniform highp sampler2D image;
uniform highp sampler2D coc;
/** Working pixels per output pixel: 1, or 2 when the gather runs at half resolution. */
uniform float scale;

const float GOLDEN_ANGLE = 2.39996323;

/** A turn of the pattern from this pixel's position alone (an integer hash: white noise, without the diagonal streaks of a gradient noise). */
float rotation() {
  uvec2 p = uvec2(gl_FragCoord.xy);
  uint h = p.x * 1973u + p.y * 9277u + 89173u;
  h = (h ^ (h >> 15u)) * 0x2c1b3c6du;
  h = (h ^ (h >> 12u)) * 0x297a2d39u;
  h ^= h >> 15u;
  return 6.28318531 * float(h) / 4294967296.0;
}

/** How far apart in blur circle (px) two sources must be to be at different depths: half a pixel and 5%. */
float margin(float c) {
  return 0.5 + 0.05 * abs(c);
}

/**
 * Sources with a blur circle below this belong to the near pass for a pixel whose blur circle is cp: in front of the focus (beyond
 * IN_FOCUS_PX) and, for a pixel itself in front of the focus, nearer than it by the margin.
 */
float nearLimit(float cp) {
  return cp < -${IN_FOCUS_PX.toFixed(1)} ? cp - margin(cp) : -${IN_FOCUS_PX.toFixed(1)};
}

/** Point i of a Vogel spiral of n points over the unit disc, turned by turn. */
vec2 vogel(int i, int n, float turn) {
  float r = sqrt((float(i) + 0.5) / float(n));
  float a = float(i) * GOLDEN_ANGLE + turn;
  return r * vec2(cos(a), sin(a));
}

/**
 * How many samples a disc of radius reach px gets: one per 2 by 2 px of its area, at least 12 and at most SAMPLES (the tier's count).
 * Beyond that spacing the prefiltered levels spread small sources between the samples.
 */
int samplesFor(float reach) {
  return int(clamp(ceil(3.14159265 * reach * reach / 4.0), 12.0, float(SAMPLES)));
}

/** The centre of this output pixel in working pixel coordinates. */
vec2 centre() {
  return gl_FragCoord.xy * scale;
}

/** How much of a source of blur radius r at distance d covers this pixel: its disc, with a one-pixel soft edge. */
float covers(float r, float d) {
  return clamp(r - d + 0.5, 0.0, 1.0);
}
`


/**
 * Near-layer gather: what blurred sources in front of the focus, and nearer than this pixel, spread over it, whatever lies behind it. Each
 * source spreads its light over its own disc, so a sample's weight is its share of that disc (the sample's area, pi Rs^2 / n, over pi R^2,
 * for n samples): the sum is the near layer's premultiplied colour and its alpha is how much of this pixel the near layer covers. The search
 * radius Rs is the largest near radius around (the dilated tile maximum), plus half a pixel for the soft edge of the discs. Output:
 * premultiplied RGBA; alpha is the near layer's opacity here.
 */
export const NEAR_FRAGMENT = /* glsl */ `
${GATHER_COMMON}
uniform highp sampler2D nearTiles;

void main() {
  ivec2 size = textureSize(coc, 0);
  vec2 p = centre();
  float search = texelFetch(nearTiles, ivec2(p) / ${TILE}, 0).r;
  if (search < 0.5) {
    gl_FragColor = vec4(0.0);
    return;
  }
  float reach = search + 0.5;
  float limit = nearLimit(texelFetch(coc, clamp(ivec2(floor(p)), ivec2(0), size - 1), 0).r);
  int n = samplesFor(reach);
  float turn = rotation();
  vec4 sum = vec4(0.0);
  float weight = 0.0;
  for (int i = 0; i < SAMPLES; i++) {
    if (i >= n) break;
    vec2 at = p + vogel(i, n, turn) * reach;
    ivec2 q = clamp(ivec2(floor(at)), ivec2(0), size - 1);
    float c = texelFetch(coc, q, 0).r;
    if (c >= limit) continue;
    float r = -c * 0.5;
    float w = covers(r, length(at - p)) * (reach * reach) / (float(n) * r * r);
    sum += w * texelFetch(image, q, 0);
    weight += w;
  }
  // More than full coverage is undersampling: normalise it to an opaque near layer.
  gl_FragColor = weight > 1.0 ? sum / weight : sum;
}
`


/** The number of samples of the far gather's second set, for sources smaller than the first set's spacing. */
export const SMALL_SAMPLES = 32

/**
 * Far-layer gather: everything this pixel shows that is not the near pass's, as three layers composited in depth order.
 *
 * - Sources nearer than this pixel (behind the focus, less blurred than it by a margin): laid over it, weighted by their share of their own
 *   disc (as the near pass weighs), so their coverage is physical: a moderately blurred object over a strongly blurred background spreads
 *   by its own blur circle, not by the background's.
 * - Sources at this pixel's depth: the same weights. Where they cover it fully (as inside a surface) they are all it shows, normalised.
 * - Sources behind: what shows through where the nearer layers do not cover; normalised. Behind a blurred pixel they are spread at least
 *   as much as the pixel itself (seen through its soft edge, the background visible around it stands in for what it hides).
 *
 * A source contributes when its own disc reaches this pixel (scatter as gather), so a sharp source next to a blurred background does not
 * spread over it: no halo. A pixel whose blur is under a pixel, or that no source reaches, keeps its own value.
 *
 * Sampling: n samples over the pixel's own disc, about `spacing` px apart. Their colour is read where they fall (texelFetch) or, for a source
 * blurred at least a prefiltered block, from the prefiltered levels with linear filtering at the sample's own position, blended between the
 * two levels around the spacing: a small bright source is spread between the samples, continuously, so its disc is even and neither blocks
 * nor bands appear. Coverage is measured from the sample's own position, with the source's own blur circle (full resolution). Sources too
 * small for that spacing (radius under it) are counted only by a second, denser set of SMALL_SAMPLES samples over a disc of about that
 * spacing, so a moderately blurred object beside a strongly blurred background keeps all of its spread.
 */
export const FAR_FRAGMENT = /* glsl */ `
${GATHER_COMMON}
uniform highp sampler2D nearTiles;
uniform highp sampler2D levelColour1;
uniform highp sampler2D levelShare1;
uniform highp sampler2D levelColour2;
uniform highp sampler2D levelShare2;
uniform highp sampler2D levelColour3;
uniform highp sampler2D levelShare3;
uniform highp sampler2D levelColour4;
uniform highp sampler2D levelShare4;
uniform highp sampler2D levelColour5;
uniform highp sampler2D levelShare5;
uniform highp sampler2D levelColour6;
uniform highp sampler2D levelShare6;
/** 1 when the prefiltered levels were drawn this run (some pixel's samples can be more than 2 px apart). */
uniform int levels;
/** 1 below a working scale of 1: what is in focus is drawn from the image (the mask), not from this layer. */
uniform int separate;
/** In focus by the mask's measure (IN_FOCUS_PX image pixels), in working pixels: such sources are not laid over a pixel behind them. */
uniform float inFocus;

/**
 * A source's colour at level L: the far sources blurred at least the level's block, averaged around the working position at, weighed by
 * how far their blur circles are at the source's own c (fully within one margin of it, not at all beyond two, smoothly between; filtered
 * across texels the range is only approximate, and a texel with no such sources reads (0, 0), which only makes it stricter), and its own
 * pixel for the rest: continuous in every input.
 */
vec4 colourAt(int L, vec2 at, vec4 own, float c) {
  if (L <= 0 || c < exp2(float(L))) return own;
  vec4 cs;
  vec4 info;
  if (L == 1) {
    vec2 uv = at / (2.0 * vec2(textureSize(levelColour1, 0)));
    info = texture(levelShare1, uv);
    cs = texture(levelColour1, uv);
  } else if (L == 2) {
    vec2 uv = at / (4.0 * vec2(textureSize(levelColour2, 0)));
    info = texture(levelShare2, uv);
    cs = texture(levelColour2, uv);
  } else if (L == 3) {
    vec2 uv = at / (8.0 * vec2(textureSize(levelColour3, 0)));
    info = texture(levelShare3, uv);
    cs = texture(levelColour3, uv);
  } else if (L == 4) {
    vec2 uv = at / (16.0 * vec2(textureSize(levelColour4, 0)));
    info = texture(levelShare4, uv);
    cs = texture(levelColour4, uv);
  } else if (L == 5) {
    vec2 uv = at / (32.0 * vec2(textureSize(levelColour5, 0)));
    info = texture(levelShare5, uv);
    cs = texture(levelColour5, uv);
  } else {
    vec2 uv = at / (64.0 * vec2(textureSize(levelColour6, 0)));
    info = texture(levelShare6, uv);
    cs = texture(levelColour6, uv);
  }
  if (info.r <= 1e-3) return own;
  float m = margin(c);
  float trust = 1.0 - smoothstep(m, 2.0 * m, max(c - info.g, info.b - c));
  return mix(own, cs / info.r, trust);
}

void main() {
  ivec2 size = textureSize(coc, 0);
  vec2 p = centre();
  ivec2 here = clamp(ivec2(floor(p)), ivec2(0), size - 1);
  vec4 own = texelFetch(image, here, 0);
  float cp = texelFetch(coc, here, 0).r;
  if (separate == 1 && abs(cp) <= inFocus) {
    // In focus, below a working scale of 1: the image shows this pixel itself, and the far layer here is only read, filtered linearly, by
    // the blurred image pixels around it. It stands for its most blurred neighbour (its blur and colour), so that what is in focus is
    // never carried out over the blurred background beside it as a halo.
    for (int y = -1; y <= 1; y++) {
      for (int x = -1; x <= 1; x++) {
        ivec2 q = clamp(here + ivec2(x, y), ivec2(0), size - 1);
        float c = texelFetch(coc, q, 0).r;
        if (abs(c) > abs(cp)) {
          cp = c;
          own = texelFetch(image, q, 0);
        }
      }
    }
  }
  float radius = abs(cp) * 0.5;
  // Nothing drawn anywhere this pixel's samples could reach (an empty sky): it stays empty.
  if (radius < 0.5 || texelFetch(nearTiles, ivec2(p) / ${TILE}, 0).g == 0.0) {
    gl_FragColor = own;
    return;
  }
  // Sampled half a pixel beyond the radius: a source's disc has a one-pixel soft edge centred on its radius.
  float reach = radius + 0.5;
  int n = samplesFor(reach);
  float spacing = reach * sqrt(3.14159265 / float(n));
  // The level whose blocks are about the spacing, and how far towards the next one.
  float lod = levels == 1 ? clamp(log2(spacing), 0.0, ${PREFILTER_LEVELS.toFixed(1)}) : 0.0;
  int l0 = int(floor(lod));
  float lf = lod - float(l0);
  // Sources of radius under the small reach are the second set's (only when the samples are more than 2 px apart).
  float small = spacing > 2.0 ? min(reach, spacing + 0.5) : 0.0;
  float m = margin(cp);
  float limit = nearLimit(cp);
  float turn = rotation();
  vec4 front = vec4(0.0);
  float frontWeight = 0.0;
  vec4 same = vec4(0.0);
  float sameWeight = 0.0;
  vec4 behind = vec4(0.0);
  float behindWeight = 0.0;
  for (int set = 0; set < 2; set++) {
    if (set == 1 && small == 0.0) break;
    int count = set == 0 ? n : min(${SMALL_SAMPLES}, SAMPLES);
    float extent = set == 0 ? reach : small;
    // The share of its own disc one sample stands for, before dividing by the source's r^2: (pi extent^2 / count) / pi.
    float area = extent * extent / float(count);
    for (int i = 0; i < SAMPLES; i++) {
      if (i >= count) break;
      vec2 at = p + vogel(i, count, turn + float(set) * 1.3) * extent;
      ivec2 q = clamp(ivec2(floor(at)), ivec2(0), size - 1);
      float c = texelFetch(coc, q, 0).r;
      if (c < limit) continue;
      // A source in focus in front of this pixel is drawn from the image (the mask, or the blur circles at a working scale of 1) and
      // spreads nowhere: it is not laid over this one. (Counted, a silhouette's mixed pixel next to this one would weigh as a disc of half a
      // pixel: a one-pixel halo.) Behind a blurred foreground it is what shows through, and counts.
      if (abs(c) <= inFocus && c < cp) continue;
      float r = max(abs(c) * 0.5, 0.5);
      // Soft at the layers' boundaries: a source between one and two margins from this pixel's depth counts partly in both layers, so
      // neighbouring pixels whose sources sit near a boundary do not switch layer from one pixel to the next.
      float beyond = smoothstep(m, 2.0 * m, c - cp);
      float before = smoothstep(m, 2.0 * m, cp - c);
      // Behind this pixel a source is spread at least as much as the pixel itself (continuously across the boundary).
      float spread = mix(r, max(r, radius), beyond);
      bool isSmall = small > 0.0 && spread + 0.5 <= small;
      if ((set == 0) == isSmall) continue;
      vec4 colour;
      if (set == 1 || l0 == 0 && lf == 0.0) {
        colour = texelFetch(image, q, 0);
      } else {
        vec4 source = texelFetch(image, q, 0);
        colour = colourAt(l0, at, source, c);
        if (lf > 0.0) colour = mix(colour, colourAt(l0 + 1, at, source, c), lf);
      }
      // What is behind is a normalised average, so its weight is the share of this pixel's gather disc it fills (sources behind are spread
      // at least this pixel's radius, so each covers the whole disc): whatever this pixel's own depth leaves uncovered and lies behind sums
      // to that share, and fills it fully.
      float wBehind = covers(spread, length(at - p)) * area / (reach * reach);
      float w = covers(r, length(at - p)) * area / (r * r);
      behind += beyond * wBehind * colour;
      behindWeight += beyond * wBehind;
      front += before * w * colour;
      frontWeight += before * w;
      same += (1.0 - beyond - before) * w * colour;
      sameWeight += (1.0 - beyond - before) * w;
    }
  }
  // The share of this pixel its own depth leaves uncovered is filled by what is behind, as far as anything behind was found, and by its
  // own layer for the rest (the deficit): (behind + deficit x own layer's average) / (behind weight + deficit). The own layer's part
  // fades in over its first quarter of weight, so the fill is continuous as that weight rises from 0 (where it is the behind's alone),
  // whether the behind is a few samples of empty sky or none at all.
  vec4 layer;
  if (sameWeight >= 1.0) {
    layer = same / sameWeight;
  } else if (sameWeight > 0.0 || behindWeight > 0.0) {
    float deficit = max(1.0 - sameWeight - behindWeight, 0.0) * (behindWeight > 0.0 ? min(1.0, 4.0 * sameWeight) : 1.0);
    vec4 sameAverage = sameWeight > 0.0 ? same / sameWeight : vec4(0.0);
    vec4 fill = (behind + deficit * sameAverage) / max(behindWeight + deficit, 1e-6);
    layer = same + (1.0 - sameWeight) * fill;
  } else {
    layer = own;
  }
  if (frontWeight > 1.0) front /= frontWeight;
  gl_FragColor = front + (1.0 - front.a) * layer;
}
`

/**
 * The composite, in the present pass (cameraView.ts): the near layer over the far layer, premultiplied (near + (1 - near.a) far), both read
 * with linear filtering from the gather's resolution. A pixel in focus (mask 0) takes its own value from the image as its far layer: in
 * focus stays exactly as rendered.
 */
export const COMPOSITE_GLSL = /* glsl */ `
uniform sampler2D focusMask;
/** 1: focusMask is the blur circles (px, signed) at the image's size, read texel for texel; 0: it is the mask itself. */
uniform int maskIsCoc;
uniform sampler2D nearLayer;
uniform sampler2D farLayer;
vec4 composite(vec4 own, vec2 uv) {
  float t = maskIsCoc == 1 ? clamp(abs(texture(focusMask, uv).r) - ${IN_FOCUS_PX.toFixed(1)}, 0.0, 1.0) : texture(focusMask, uv).r;
  vec4 far = t > 0.0 ? mix(own, texture(farLayer, uv), t) : own;
  vec4 near = texture(nearLayer, uv);
  return near + (1.0 - near.a) * far;
}
`

/** Test probe: the blur circle (px) of one object distance, through blurCirclePx. */
export const PROBE_BLUR_FRAGMENT = /* glsl */ `
precision highp float;
uniform float objectM;
${BLUR_CIRCLE_GLSL}
void main() {
  gl_FragColor = vec4(blurCirclePx(objectM), 0.0, 0.0, 1.0);
}
`

/** Test probe: copies a rectangle of a texture (texel for texel) into a float target that can be read back. */
export const PROBE_COPY_FRAGMENT = /* glsl */ `
precision highp float;
uniform highp sampler2D source;
uniform ivec2 origin;
void main() {
  gl_FragColor = texelFetch(source, origin + ivec2(gl_FragCoord.xy), 0);
}
`
