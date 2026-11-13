import * as THREE from 'three'
import { FALSE_COLOUR_BANDS, REC709_OETF, SIGNAL_LUMA_WEIGHTS, type FalseColourBand } from '../../core/optics/falseColour'
import { COMPOSITE_GLSL, SANITIZE_GLSL } from './dofShaders'

/**
 * The camera view's display pass: the last pass of the camera view, drawn into the sensor gate. Per pixel:
 *
 *   picture: image (scene-linear, premultiplied by coverage) --[depth of field's composite]--> clip test --> divide by coverage
 *     --> x exposure (the camera's, its own uniform) --> ACES Filmic (three's chunk, the curve the editor view gets) --> blend over black by coverage
 *     --> sRGB transfer --> canvas
 *   false colour: the composite x exposure (still premultiplied: blended over black by coverage) --> BT.709 OETF per channel --> Rec. 709
 *     luma in percent (videoSignalPercent in core) --> the band's colour, or grey at the signal's level between bands --> canvas
 *
 * False colour bands the Rec. 709 video signal for the camera's exposure, not the on-screen picture: 18% grey reads 41% (green) whatever the
 * picture's tone curve does. The signal is that of the pixel as the view shows it, blended over black by its coverage, as a monitor bands the
 * signal of the pixel it shows: an uncovered pixel is black, signal 0 (purple). (Coverage is blended in linear light for the picture too: the
 * half-covered edge test in e2e/views.spec.ts pins that.) A clipped pixel (CLIPPED_GLSL) is display white, and the top band's colour in false
 * colour. With depth of field, the clip state used for false colour is the image's before the blur (a blurred clipped highlight falls below
 * the ceiling; its source pixels do not), so false colour marks where the sensor clipped, not the blurred disc around it.
 *
 * The band table reaches the shader as uniforms built from FALSE_COLOUR_BANDS; the GLSL holds none of its numbers.
 */

/**
 * A stored half-float value at or above this is clipped: half float's largest finite value is 65504, and values just under it are already
 * rounded in steps of 32, so 65000 leaves a margin for that rounding (and for MSAA averaging a clipped sample with a slightly darker one).
 */
export const CLIP_LEVEL = 65000

/**
 * GLSL: `imageClipped(texel)` is true when a stored pixel of the camera view's linear image cannot be trusted as a radiance: a channel at or
 * above `CLIP_LEVEL` times the pixel's coverage (alpha; stored values are premultiplied by it), or not finite (an overflow to infinity, or the
 * NaN an infinity makes under a transparent surface). Tested on the stored values, before anything divides or multiplies them.
 */
export const CLIPPED_GLSL = /* glsl */ `
bool imageClipped(vec4 texel) {
  bvec3 bad = bvec3(isnan(texel.r) || isinf(texel.r), isnan(texel.g) || isinf(texel.g), isnan(texel.b) || isinf(texel.b));
  if (any(bad) || isnan(texel.a)) return true;
  // Stored values are premultiplied by coverage: an edge pixel whose covered samples sat at the ceiling holds the ceiling times its coverage.
  // Coverage 0 (nothing drawn) is held to 1, so an empty pixel is never clipped.
  float coverage = texel.a > 0.0 ? min(texel.a, 1.0) : 1.0;
  return any(greaterThanEqual(texel.rgb, vec3(${CLIP_LEVEL.toFixed(1)} * coverage)));
}
`

/** How many bands the shader's arrays hold. */
export const MAX_BANDS = 8

export type FalseColourUniforms = {
  bandCount: { value: number }
  bandRange: { value: THREE.Vector2[] }
  bandColour: { value: THREE.Vector3[] }
}

/** The shader's band uniforms from a band table (the core table by default): each band's [from, to) in percent and its sRGB colour. */
export function falseColourUniforms(bands: readonly FalseColourBand[] = FALSE_COLOUR_BANDS): FalseColourUniforms {
  if (bands.length > MAX_BANDS) throw new Error(`false colour: ${bands.length} bands, the shader holds ${MAX_BANDS}`)
  const range = Array.from({ length: MAX_BANDS }, (_, i) => (bands[i] ? new THREE.Vector2(bands[i].from, bands[i].to) : new THREE.Vector2()))
  const colour = Array.from({ length: MAX_BANDS }, (_, i) => (bands[i] ? new THREE.Vector3(...bands[i].rgb) : new THREE.Vector3()))
  return { bandCount: { value: bands.length }, bandRange: { value: range }, bandColour: { value: colour } }
}

/**
 * GLSL: `falseColourOf(signal)`: the colour of the band holding `signal` (percent, 0..100; [from, to), the last band including its `to`), or
 * grey at the signal's own level between bands. `topBandColour()`: the last band's colour (the table runs upward; red, for clipping).
 */
export const FALSE_COLOUR_GLSL = /* glsl */ `
#define MAX_BANDS ${MAX_BANDS}
uniform int bandCount;
uniform vec2 bandRange[MAX_BANDS];
uniform vec3 bandColour[MAX_BANDS];
vec3 falseColourOf(float signal) {
  for (int i = 0; i < MAX_BANDS; i++) {
    if (i >= bandCount) break;
    vec2 r = bandRange[i];
    if (signal >= r.x && (signal < r.y || (i == bandCount - 1 && signal <= r.y))) return bandColour[i];
  }
  return vec3(signal / 100.0);
}
vec3 topBandColour() {
  return bandColour[max(bandCount - 1, 0)];
}
`

const f = (v: number) => v.toFixed(6)
/**
 * GLSL: `videoSignal(exposed)`, the false-colour signal of an exposed linear colour: videoSignalPercent in core (the BT.709 OETF per
 * channel, Rec. 709 luma, percent, clamped to 0..100). The OETF's constants come from core; the weights are a uniform from core. Proven equal
 * to the core function by a pixel test (e2e/monitoring.spec.ts).
 */
const SIGNAL_GLSL = /* glsl */ `
uniform vec3 lumaWeights;
vec3 rec709Oetf(vec3 L) {
  L = max(L, vec3(0.0));
  vec3 low = ${f(REC709_OETF.slope)} * L;
  vec3 high = ${f(REC709_OETF.gain)} * pow(L, vec3(${f(REC709_OETF.exponent)})) - ${f(REC709_OETF.offset)};
  return mix(high, low, vec3(lessThan(L, vec3(${f(REC709_OETF.linearBelow)}))));
}
float videoSignal(vec3 exposed) {
  return clamp(100.0 * dot(rec709Oetf(exposed), lumaWeights), 0.0, 100.0);
}
`

export const DISPLAY_VERTEX = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`

/**
 * What the pass writes: the display image (0), the linear composite before exposure (1, for the browser tests' and metering's reads, which
 * must not see false colour), or the false-colour signal in red and the clip mark in green (2, for the browser tests).
 */
export const OUTPUT_DISPLAY = 0
export const OUTPUT_LINEAR = 1
export const OUTPUT_SIGNAL = 2

export const DISPLAY_FRAGMENT = /* glsl */ `
// three's tone-mapping chunk multiplies by its exposure uniform inside ACESFilmicToneMapping (color *= toneMappingExposure / 0.6, as for the
// editor view). Renamed here, that uniform is this pass's own: the camera's exposure, independent of the renderer's.
#define toneMappingExposure exposure
#include <tonemapping_pars_fragment>
uniform highp sampler2D image;
uniform bool falseColour;
uniform int outputMode;
varying vec2 vUv;
${CLIPPED_GLSL}
${SANITIZE_GLSL}
${FALSE_COLOUR_GLSL}
${SIGNAL_GLSL}
#ifdef DEPTH_OF_FIELD
${COMPOSITE_GLSL}
#endif
// The image with a bilinear filter of its sanitised texels (a target smaller than the gate is scaled up smoothly; a non-finite stored value
// never reaches the filter). At the gate's own size every pixel falls on a texel's centre and is read exactly.
vec4 imageAt(vec2 uv) {
  ivec2 size = textureSize(image, 0);
  vec2 t = uv * vec2(size) - 0.5;
  ivec2 i = ivec2(floor(t));
  vec2 f = t - floor(t);
  ivec2 top = size - 1;
  vec4 a = sanitize(texelFetch(image, clamp(i, ivec2(0), top), 0));
  vec4 b = sanitize(texelFetch(image, clamp(i + ivec2(1, 0), ivec2(0), top), 0));
  vec4 c = sanitize(texelFetch(image, clamp(i + ivec2(0, 1), ivec2(0), top), 0));
  vec4 d = sanitize(texelFetch(image, clamp(i + ivec2(1, 1), ivec2(0), top), 0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}
void main() {
  vec4 own = imageAt(vUv);
  vec4 texel = own;
#ifdef DEPTH_OF_FIELD
  texel = composite(own, vUv);
#endif
  if (outputMode == ${OUTPUT_LINEAR}) {
    gl_FragColor = texel;
    return;
  }
  bool clipped = imageClipped(texel);
  // Where the sensor clipped: the image before depth of field (a blurred clipped highlight falls below the ceiling, its source does not).
  bool sensorClipped = clipped || imageClipped(own);
  float coverage = clamp(texel.a, 0.0, 1.0);
  // Multisampled edges hold radiance times coverage: undo that before tone mapping, then blend over black (nothing seen).
  vec3 radiance = coverage > 0.0 ? texel.rgb / coverage : vec3(0.0);
  vec3 shown = clipped ? vec3(1.0) : ACESFilmicToneMapping(radiance) * coverage;
  vec3 encoded = sRGBTransferOETF(vec4(shown, 1.0)).rgb;
  // The video signal for the camera's exposure (not the picture's tone curve): the exposed value blended over black by coverage.
  float signal = videoSignal(clipped ? vec3(1.0) : texel.rgb * exposure);
  if (outputMode == ${OUTPUT_SIGNAL}) {
    gl_FragColor = vec4(signal, sensorClipped ? 1.0 : 0.0, 0.0, 1.0);
    return;
  }
  if (falseColour) encoded = sensorClipped ? topBandColour() : falseColourOf(signal);
  gl_FragColor = vec4(encoded, 1.0);
}
`

/** The texture uniforms of the display pass, cleared after each draw. */
export const DISPLAY_INPUTS = ['image', 'focusMask', 'nearLayer', 'farLayer'] as const

/** The band uniforms of every display material: built once from the core table at start-up, shared. */
let bands: FalseColourUniforms | null = null
const sharedBands = () => (bands ??= falseColourUniforms())

/**
 * The display pass's material; `dof` adds depth of field's composite. Three adds neither tone mapping nor an output transfer to it
 * (`toneMapped: false`): the shader does both itself, whatever the target, so its output is display-encoded everywhere.
 */
export function createDisplayMaterial(dof: boolean): THREE.ShaderMaterial {
  const b = sharedBands()
  const uniforms: Record<string, THREE.IUniform> = {
    image: { value: null },
    exposure: { value: 1 },
    falseColour: { value: false },
    outputMode: { value: OUTPUT_DISPLAY },
    lumaWeights: { value: new THREE.Vector3(...SIGNAL_LUMA_WEIGHTS) },
    bandCount: b.bandCount,
    bandRange: b.bandRange,
    bandColour: b.bandColour,
  }
  if (dof) Object.assign(uniforms, { focusMask: { value: null }, maskIsCoc: { value: 0 }, nearLayer: { value: null }, farLayer: { value: null } })
  return new THREE.ShaderMaterial({
    name: dof ? 'camera-view-present-dof' : 'camera-view-present',
    uniforms,
    defines: dof ? { DEPTH_OF_FIELD: 1 } : {},
    vertexShader: DISPLAY_VERTEX,
    fragmentShader: DISPLAY_FRAGMENT,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
  })
}

/** Test probe: `falseColourOf` alone, for signals (percent) held in the red channel of a one-row float texture, one per pixel. */
export function createFalseColourProbeMaterial(): THREE.ShaderMaterial {
  const b = sharedBands()
  return new THREE.ShaderMaterial({
    name: 'false-colour-probe',
    uniforms: { signals: { value: null }, bandCount: b.bandCount, bandRange: b.bandRange, bandColour: b.bandColour },
    vertexShader: DISPLAY_VERTEX,
    fragmentShader: /* glsl */ `
uniform highp sampler2D signals;
${FALSE_COLOUR_GLSL}
void main() {
  gl_FragColor = vec4(falseColourOf(texelFetch(signals, ivec2(int(gl_FragCoord.x), 0), 0).r), 1.0);
}
`,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
  })
}
