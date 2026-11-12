/**
 * GLSL of the camera view's depth of field (see dof.ts for the passes and why they are built this way). Every pass draws one full-screen
 * triangle into its own target and reads its inputs with `texelFetch`, so no pass filters across a depth edge.
 */

/** Size of a tile of the near-blur maximum, in full-resolution pixels. */
export const TILE = 16

/** The furthest the tile maximum is dilated, in tiles: covers a blur radius of TILE * MAX_DILATE px (at least 8% of a 4K-wide gate). */
export const MAX_DILATE = 12

/** A blur circle below this diameter (px) is in focus: such a pixel is passed through unchanged. Sources more in front are the near layer. */
export const IN_FOCUS_PX = 1

/** Half float's largest value: what a clipped (or non-finite) stored channel is taken as, times its coverage. */
export const HALF_MAX = 65504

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

/** Change reduction: one texel, 1 when any tile changed. */
export const GATE_FRAGMENT = /* glsl */ `
precision highp float;
uniform highp sampler2D tiles;
void main() {
  ivec2 size = textureSize(tiles, 0);
  float changed = 0.0;
  for (int y = 0; y < size.y; y++) {
    if (changed > 0.0) break;
    for (int x = 0; x < size.x; x++) {
      changed = max(changed, texelFetch(tiles, ivec2(x, y), 0).b);
    }
  }
  gl_FragColor = vec4(changed, 0.0, 0.0, 1.0);
}
`

/**
 * The thin-lens blur circle (diameter, mm on the sensor) of `blurCircleMm` in src/core/optics/lens.ts, with the same clamps: focus at least
 * `1.2 f`, object distance at least 1 mm. A depth of infinity (`isinf`, or any depth beyond 1e30 m; `INFINITE_M` is how the passes write
 * it, since a division by zero is undefined in GLSL ES) gives the limit f^2 / (N (s - f)).
 * Signed in pixels: negative in front of the (clamped) focus. The one implementation in GLSL: the blur-circle pass and the test probe use it.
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
 * clipped pixel is still clipped for the present pass (`imageClipped` compares with CLIP_LEVEL times coverage), and an Inf never meets a 0.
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
 * Blur-circle pass: per pixel, the signed blur-circle diameter in pixels of the full-resolution image. The depth is the nearest in the 3 by 3
 * neighbourhood: a silhouette pixel's colour is a multisampled mix of the object and what is behind it, while the depth buffer holds one
 * sample; taking the nearer depth treats every such mixed pixel as the object (in focus, it stays sharp and is never spread over a blurred
 * background as a halo). Window depth 1 (nothing drawn: sky, or empty) is at infinity.
 */
export const COC_FRAGMENT = /* glsl */ `
precision highp float;
uniform highp sampler2D depthTexture;
${BLUR_CIRCLE_GLSL}
${VIEW_DEPTH_GLSL}

void main() {
  ivec2 size = textureSize(depthTexture, 0);
  ivec2 p = ivec2(gl_FragCoord.xy);
  float w = 1.0;
  for (int y = -1; y <= 1; y++) {
    for (int x = -1; x <= 1; x++) {
      ivec2 q = clamp(p + ivec2(x, y), ivec2(0), size - 1);
      w = min(w, texelFetch(depthTexture, q, 0).r);
    }
  }
  gl_FragColor = vec4(blurCirclePx(viewDepth(w)), 0.0, 0.0, 1.0);
}
`

/**
 * Tile pass: for each TILE by TILE block of the image, the largest near-layer blur radius (px, from each pixel's own depth: a neighbour's
 * nearer depth that the blur-circle pass takes is in this tile or the next, which the dilation covers); the largest coverage (0 where nothing
 * at all is drawn: a plain background's sky, which no gather needs to blur); and whether anything in it differs from the last run (its depth
 * or its image), or there is no usable last run (history 0).
 */
export const TILE_FRAGMENT = /* glsl */ `
precision highp float;
uniform highp sampler2D depthNow;
uniform highp sampler2D depthBefore;
uniform highp sampler2D image;
uniform highp sampler2D imageBefore;
uniform int history;
/** TILE, as a uniform: a loop bounded by a uniform is not unrolled, which keeps the program quick to compile. */
uniform int tile;
${BLUR_CIRCLE_GLSL}
${VIEW_DEPTH_GLSL}
${SANITIZE_GLSL}
void main() {
  ivec2 size = textureSize(image, 0);
  ivec2 origin = ivec2(gl_FragCoord.xy) * tile;
  float r = 0.0;
  float covered = 0.0;
  float changed = history == 0 ? 1.0 : 0.0;
  for (int y = 0; y < tile; y++) {
    for (int x = 0; x < tile; x++) {
      ivec2 q = origin + ivec2(x, y);
      if (q.x < size.x && q.y < size.y) {
        float w = texelFetch(depthNow, q, 0).r;
        if (w < 1.0) r = max(r, -blurCirclePx(viewDepth(w)) * 0.5);
        vec4 t = sanitize(texelFetch(image, q, 0));
        if (t != vec4(0.0)) covered = 1.0;
        if (w != texelFetch(depthBefore, q, 0).r || t != texelFetch(imageBefore, q, 0)) changed = 1.0;
      }
    }
  }
  gl_FragColor = vec4(r, covered, changed, 1.0);
}
`

/**
 * Keeps this run's image, sanitised: every later pass reads this copy (no pass sanitises per sample), and the next run compares with it.
 */
export const KEEP_FRAGMENT = /* glsl */ `
precision highp float;
uniform highp sampler2D image;
${SANITIZE_GLSL}
void main() {
  gl_FragColor = sanitize(texelFetch(image, ivec2(gl_FragCoord.xy), 0));
}
`

/**
 * Dilation pass: each tile takes the largest near radius and coverage of the tiles within `reach` tiles, so a near source can reach every
 * pixel it covers, and a tile whose neighbourhood holds nothing drawn is known to be empty for every gather.
 */
export const DILATE_FRAGMENT = /* glsl */ `
precision highp float;
uniform highp sampler2D tiles;
uniform int reach;
void main() {
  ivec2 size = textureSize(tiles, 0);
  ivec2 p = ivec2(gl_FragCoord.xy);
  vec3 r = vec3(0.0);
  // Bounded by the uniform (at most MAX_DILATE): not unrolled, quick to compile.
  for (int y = -reach; y <= reach; y++) {
    for (int x = -reach; x <= reach; x++) {
      ivec2 q = p + ivec2(x, y);
      if (q.x >= 0 && q.y >= 0 && q.x < size.x && q.y < size.y) r = max(r, texelFetch(tiles, q, 0).rgb);
    }
  }
  gl_FragColor = vec4(r, 1.0);
}
`

/** Levels of the far layer's prefiltered sources: blocks of 2, 4, 8 and 16 full-resolution pixels. */
export const PREFILTER_LEVELS = 4

/**
 * Prefilter, one level: each texel averages the four texels below it (the full-resolution image, or the level below) that belong to the far
 * layer and are blurred by at least this level's block size (2^level px). Only such sources are spread over the block: an in-focus or near
 * texel is left out, so nothing sharp is smeared. Two outputs, drawn by two programs (COLOUR defined or not): the average premultiplied
 * colour of the included texels; and their average blur circle, the fraction of the block they make up, and where their light is (the
 * brightness-weighted centroid, in full-resolution pixels from the block's corner), so a lone glint in a block keeps its exact position.
 */
export const PREFILTER_FRAGMENT = /* glsl */ `
precision highp float;
uniform highp sampler2D colourBelow;
uniform highp sampler2D cocBelow;
/** 1 when the level below is the full-resolution image (its sanitised copy; its blur circle in .r, weight 1, centre at its middle). */
uniform int fromFull;
uniform float block;
void main() {
  ivec2 size = textureSize(colourBelow, 0);
  ivec2 origin = ivec2(gl_FragCoord.xy) * 2;
  float childBlock = block * 0.5;
  vec4 colour = vec4(0.0);
  float c = 0.0;
  float weight = 0.0;
  vec2 at = vec2(0.0);
  float light = 0.0;
  for (int k = 0; k < 4; k++) {
    ivec2 q = min(origin + ivec2(k & 1, k >> 1), size - 1);
    vec4 cw = texelFetch(cocBelow, q, 0);
    float w = fromFull == 1 ? 1.0 : cw.g;
    if (cw.r < block || w <= 0.0) continue;
    vec4 t = texelFetch(colourBelow, q, 0);
        colour += w * t;
    c += w * cw.r;
    weight += w;
    // Where this child's light is, from this block's corner: its own centroid (or middle), weighted by its brightness (and a little by
    // its share, so a dark block's centroid is its middle).
    vec2 child = vec2(q - origin) * childBlock + (fromFull == 1 ? vec2(0.5) : cw.ba);
    float e = w * (dot(t.rgb, vec3(0.2126, 0.7152, 0.0722)) + 1e-6);
    at += e * child;
    light += e;
  }
#ifdef COLOUR
  gl_FragColor = weight > 0.0 ? colour / weight : vec4(0.0);
#else
  gl_FragColor = vec4(weight > 0.0 ? c / weight : 0.0, weight / 4.0, light > 0.0 ? at / light : vec2(block * 0.5));
#endif
}
`

/**
 * Shared by the gathers: the sample pattern and the pixel this output pixel stands for. The pattern is a Vogel (golden-angle) spiral of
 * up to SAMPLES points filling the unit disc evenly, turned per pixel by a hash of the pixel's position (nothing else):
 * undersampling shows as fine noise, not rings, and every frame of a still scene is identical.
 */
const GATHER_COMMON = /* glsl */ `
precision highp float;
uniform highp sampler2D image;
uniform highp sampler2D coc;
/** Full-resolution pixels per output pixel: 1, or 2 when the gather runs at half resolution. */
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

/**
 * Sources with a blur circle below this are nearer than a pixel whose blur circle is cp, and belong to its near layer: in front of the focus
 * (beyond IN_FOCUS_PX) and, for a pixel itself in front of the focus, nearer than it by a margin. The rest (the pixel's own depth, and
 * behind it) are its far layer. Within the near side a nearer source is laid over a farther one rather than averaged with it.
 */
float nearLimit(float cp) {
  return cp < -${IN_FOCUS_PX.toFixed(1)} ? cp - (0.5 + 0.05 * abs(cp)) : -${IN_FOCUS_PX.toFixed(1)};
}

/** Point i of a Vogel spiral of n points over the unit disc, turned by turn. */
vec2 vogel(int i, int n, float turn) {
  float r = sqrt((float(i) + 0.5) / float(n));
  float a = float(i) * GOLDEN_ANGLE + turn;
  return r * vec2(cos(a), sin(a));
}

/**
 * How many samples a disc of radius reach px gets: one per 2 by 2 px of its area, at least 8 and at most SAMPLES (the tier's count). Up to
 * that spacing a small source is found by its neighbours' samples too; beyond it the prefiltered levels spread small sources over blocks.
 * Only large discs are undersampled.
 */
int samplesFor(float reach) {
  return int(clamp(ceil(3.14159265 * reach * reach / 4.0), 8.0, float(SAMPLES)));
}


/** The centre of this output pixel in full-resolution pixel coordinates. */
vec2 centre() {
  return gl_FragCoord.xy * scale;
}

/** How much of a source of blur radius r at distance d covers this pixel: its disc, with a one-pixel soft edge. */
float covers(float r, float d) {
  return clamp(r - d + 0.5, 0.0, 1.0);
}
`

/**
 * Near-layer gather: what blurred sources in front of the focus, and nearer than this pixel, spread over it, whatever lies behind it. Each source spreads its
 * light over its own disc, so a sample's weight is its share of that disc (the sample's area, pi Rs^2 / n, over pi R^2, for n samples): the sum is the
 * near layer's premultiplied colour and its alpha is how much of this pixel the near layer covers. The search radius Rs is the largest near
 * radius around (the dilated tile maximum), plus half a pixel for the soft edge of the discs. Output: premultiplied RGBA; alpha is the near layer's opacity here.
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
  // Sampled half a pixel beyond the largest radius: a source's disc has a one-pixel soft edge centred on its radius.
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
    float w = covers(r, length(vec2(q) + 0.5 - p)) * (reach * reach) / (float(n) * r * r);
    sum += w * texelFetch(image, q, 0);
    weight += w;
  }
  // More than full coverage is undersampling: normalise it to an opaque near layer.
  gl_FragColor = weight > 1.0 ? sum / weight : sum;
}
`

/**
 * Far-layer gather: the in-focus and behind-focus sources (scatter as gather). Within this pixel's own blur radius, a source contributes when
 * its own disc reaches this pixel, weighted by 1 / R^2 (its light spread over its disc), and the sum is normalised. A sharp source nearer
 * than a blurred background has a small disc and does not reach it: no halo. A pixel whose blur is under a pixel, or that no source reaches,
 * keeps its own value. A pixel in front of the focus takes as its far layer its own depth and what is behind it (see below). Output:
 * premultiplied RGBA (alpha = coverage).
 *
 * The samples are n points over the disc, about `spacing` px apart. A source smaller than that (a glint, a small lamp) would be hit by
 * a few samples of one pixel and missed by its neighbours' (a speckled disc), so when the samples are more than 2 px apart a sample reads a
 * prefiltered level: blocks one level coarser than the spacing (a block of about the spacing still left a visibly speckled disc), and at
 * most half the radius (coarser blocks moved the disc's edge). There a small source is spread over its block and every sample landing in
 * the block sees its share. Only far sources blurred at least the block's size are in a block, so nothing sharp is smeared. Coverage is
 * measured from where the block's light is (its centroid), so a lone bright source keeps a hard-edged disc; a block of mixed content can
 * move its part of an edge by up to half a block. A block on the rim of the sampled disc gets fewer samples than one inside it, which the
 * weights correct.
 */
export const FAR_FRAGMENT = /* glsl */ `
${GATHER_COMMON}
uniform highp sampler2D nearTiles;
uniform highp sampler2D colour1;
uniform highp sampler2D coc1;
uniform highp sampler2D colour2;
uniform highp sampler2D coc2;
uniform highp sampler2D colour3;
uniform highp sampler2D coc3;
uniform highp sampler2D colour4;
uniform highp sampler2D coc4;

/**
 * A source at this level under the point at: its colour, blur circle and weight (the share of its block), where its light is, and the
 * middle of its block (or pixel).
 */
void source(int level, vec2 at, ivec2 size, out vec4 colour, out float c, out float weight, out vec2 centre, out vec2 middle) {
  if (level == 0) {
    ivec2 q = clamp(ivec2(floor(at)), ivec2(0), size - 1);
    colour = texelFetch(image, q, 0);
    c = texelFetch(coc, q, 0).r;
    weight = 1.0;
    centre = vec2(q) + 0.5;
    middle = centre;
    return;
  }
  float block = exp2(float(level));
  ivec2 q = ivec2(floor(at / block));
  vec4 cw;
  if (level == 1) {
    q = clamp(q, ivec2(0), textureSize(coc1, 0) - 1);
    colour = texelFetch(colour1, q, 0);
    cw = texelFetch(coc1, q, 0);
  } else if (level == 2) {
    q = clamp(q, ivec2(0), textureSize(coc2, 0) - 1);
    colour = texelFetch(colour2, q, 0);
    cw = texelFetch(coc2, q, 0);
  } else if (level == 3) {
    q = clamp(q, ivec2(0), textureSize(coc3, 0) - 1);
    colour = texelFetch(colour3, q, 0);
    cw = texelFetch(coc3, q, 0);
  } else {
    q = clamp(q, ivec2(0), textureSize(coc4, 0) - 1);
    colour = texelFetch(colour4, q, 0);
    cw = texelFetch(coc4, q, 0);
  }
  c = cw.r;
  weight = cw.g;
  centre = vec2(q) * block + cw.ba;
  middle = (vec2(q) + 0.5) * block;
}

void main() {
  ivec2 size = textureSize(coc, 0);
  vec2 p = centre();
  ivec2 here = clamp(ivec2(floor(p)), ivec2(0), size - 1);
  vec4 own = texelFetch(image, here, 0);
  float radius = abs(texelFetch(coc, here, 0).r) * 0.5;
  // Nothing drawn anywhere this pixel's samples could reach (an empty sky): it stays empty.
  if (radius < 0.5 || texelFetch(nearTiles, ivec2(p) / ${TILE}, 0).g == 0.0) {
    gl_FragColor = own;
    return;
  }
  // The samples' spacing: the disc's area shared among them.
  // Sampled half a pixel beyond the radius: a source's disc has a one-pixel soft edge centred on its radius, and cutting the samples off at
  // the radius would pull every disc's edge in by a quarter of a pixel.
  float reach = radius + 0.5;
  int n = samplesFor(reach);
  float spacing = reach * sqrt(3.14159265 / float(n));
  // Samples 2 px apart or closer already find a small source in most pixels: no prefilter (measured: 2 px blocks on a 6 px radius made the
  // disc 9% small). A block is at most half the radius: a coarser one would move the disc's edge by a sizeable part of the disc.
  float finest = spacing <= 2.0 ? 0.0 : ceil(log2(spacing)) + 1.0;
  int level = int(clamp(min(finest, floor(log2(max(reach * 0.5, 1.0)))), 0.0, ${PREFILTER_LEVELS.toFixed(1)}));
  // A near pixel (blurred, in front of the focus): its far layer is its own depth, scattered as usual, and what is behind it, which it hides
  // and the image does not hold. Seen through its soft edge, that is taken as the sources behind it nearby, spread at least as much as the
  // pixel itself (the background visible around it), so the edge is soft on both sides of the silhouette. Read at full resolution: the
  // prefiltered levels hold only far sources blurred at least a block, and these may be near or sharp.
  float cp = texelFetch(coc, here, 0).r;
  bool hidden = cp < -${IN_FOCUS_PX.toFixed(1)};
  float limit = nearLimit(cp);
  float behind = cp + 0.5 + 0.05 * abs(cp);
  if (hidden) level = 0;
  float turn = rotation();
  float block = exp2(float(level));
  vec4 sum = vec4(0.0);
  float weight = 0.0;
  for (int i = 0; i < SAMPLES; i++) {
    if (i >= n) break;
    vec4 colour;
    float c;
    float share;
    vec2 at;
    vec2 middle;
    source(level, p + vogel(i, n, turn) * reach, size, colour, c, share, at, middle);
    if (share <= 0.0 || c < limit) continue;
    float r = max(abs(c) * 0.5, 0.5);
    if (hidden && c > behind) r = max(r, radius);
    float w = share * covers(r, length(at - p)) / (r * r);
    // A block on the rim of the gathered disc is partly outside it and so gets fewer samples than a block inside: count each of its samples
    // for the part outside (estimated across the rim, which is nearly straight over one block), or the disc's shoulder would droop inward.
    if (level > 0) w /= clamp((reach - length(middle - p)) / block + 0.5, 0.25, 1.0);
    sum += w * colour;
    weight += w;
  }
  gl_FragColor = weight > 0.0 ? sum / weight : own;
}
`

/**
 * Composite, at full resolution: the near layer over the far layer, premultiplied (out = near + (1 - near.a) far). A pixel whose own blur is
 * under IN_FOCUS_PX takes its own full-resolution value as its far layer (in focus stays exactly as rendered, also when the gathers ran at
 * half resolution); between 1 and 2 px it blends into the gathered far layer.
 */
export const COMPOSITE_FRAGMENT = /* glsl */ `
precision highp float;
uniform highp sampler2D image;
uniform highp sampler2D coc;
uniform sampler2D nearLayer;
uniform sampler2D farLayer;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  vec2 uv = gl_FragCoord.xy / vec2(textureSize(image, 0));
  vec4 own = texelFetch(image, p, 0);
  float c = abs(texelFetch(coc, p, 0).r);
  vec4 far = c <= ${IN_FOCUS_PX.toFixed(1)} ? own : mix(own, texture(farLayer, uv), clamp(c - ${IN_FOCUS_PX.toFixed(1)}, 0.0, 1.0));
  vec4 near = texture(nearLayer, uv);
  gl_FragColor = near + (1.0 - near.a) * far;
}
`

/** Test probe: the blur circle (px) of one object distance, through `blurCirclePx`. */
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
