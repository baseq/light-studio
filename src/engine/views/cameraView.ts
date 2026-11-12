import * as THREE from 'three'
import type { DofLayers } from '../effects/dof'
import { COMPOSITE_GLSL, SANITIZE_GLSL } from '../effects/dofShaders'

/**
 * The camera view's image chain. Each frame the scene is rendered through the active camera into an offscreen target of scene-linear
 * radiance (`renderImage`), then drawn into the sensor gate's rectangle on the canvas (`present`).
 *
 *   scene --renderImage--> image (half-float, linear, no exposure, no tone mapping; alpha = coverage)
 *         --[passes: depth of field comes here (Task 5)]-->
 *         --present--> canvas (exposure, tone mapping, sRGB; Task 6 replaces this pass with the display pass)
 *
 * The target's alpha is coverage: what the scene draws (geometry, an image background) writes 1, empty space against a plain-colour
 * (or hidden) background stays 0. A camera sees nothing there: it is shown black.
 *
 * Half float holds at most 65504. A stored value at or above `CLIP_LEVEL` (or not finite: an overflow, or a NaN made from one) says the true
 * radiance is unknown and at least that bright; such a pixel is shown as display white (see `CLIPPED_GLSL`, which later passes reuse to mark
 * clipped pixels).
 */

/** How the camera view's image is held. */
export type ImageFormat =
  /** Scene-linear half float, with this many MSAA samples (0 or 4). */
  | { kind: 'half-float'; samples: number }
  /** Half float cannot be rendered to here: the scene is drawn straight into the gate rectangle, exposed and tone-mapped by the renderer. */
  | { kind: 'direct' }

const MSAA_SAMPLES = 4
let warned = false

/**
 * Which camera-view pipeline this device runs. `linear`: the offscreen scene-linear image with passes between the render and the
 * presentation. `direct`: no half-float target, so the scene is drawn straight into the gate, exposed and tone-mapped by the renderer;
 * passes that need the linear image (depth of field, the display pass) read this and switch themselves off.
 */
export type CameraPipeline = 'linear' | 'direct'
let pipeline: CameraPipeline = 'linear'

/** The camera-view pipeline of the mounted canvas ('linear' until one has chosen). */
export function cameraPipeline(): CameraPipeline {
  return pipeline
}

/**
 * The best image format this renderer offers: half float when a half-float colour attachment is renderable (EXT_color_buffer_half_float or
 * EXT_color_buffer_float), with 4 samples when the GPU can multisample RGBA16F; otherwise none (rendered directly), with one console warning.
 */
export function chooseImageFormat(gl: THREE.WebGLRenderer): ImageFormat {
  const renderable = gl.capabilities.isWebGL2 && (gl.extensions.has('EXT_color_buffer_half_float') || gl.extensions.has('EXT_color_buffer_float'))
  if (!renderable) {
    if (!warned) {
      warned = true
      console.warn('Light Studio: half-float render targets are not available; the camera view is drawn directly (exposed and tone-mapped only, without depth of field or the display pass).')
    }
    return { kind: 'direct' }
  }
  const context = gl.getContext() as WebGL2RenderingContext
  let samples = 0
  try {
    const counts = context.getInternalformatParameter(context.RENDERBUFFER, context.RGBA16F, context.SAMPLES) as Int32Array | null
    if (counts && Array.from(counts).some((n) => n >= MSAA_SAMPLES)) samples = MSAA_SAMPLES
  } catch {
    samples = 0
  }
  return { kind: 'half-float', samples }
}

/** A triangle that covers the whole viewport (clip space), with texture coordinates 0..1 over the visible part. */
function fullScreenTriangle(): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3))
  g.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 2, 0, 0, 2], 2))
  return g
}

/**
 * A stored half-float value at or above this is clipped: half float's largest finite value is 65504, and values just under it are already
 * rounded in steps of 32, so 65000 leaves a margin for that rounding (and for MSAA averaging a clipped sample with a slightly darker one).
 */
export const CLIP_LEVEL = 65000

/**
 * GLSL: `imageClipped(texel)` is true when a stored pixel of the camera view's linear image cannot be trusted as a radiance: a channel at or
 * above `CLIP_LEVEL` times the pixel's coverage (alpha; stored values are premultiplied by it), or not finite (an overflow to infinity, or the NaN an infinity makes under a transparent surface). Tested on the
 * stored values, before anything divides or multiplies them. The display pass (Task 6) reuses it to mark these pixels as clipped.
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

/**
 * The present pass's shader: exposure and tone mapping come from three's own chunks, through the renderer's `toneMapping` and
 * `toneMappingExposure` (the same curve and the same exposure placement as the editor view), then three's output transfer (sRGB). The image
 * is read with a bilinear filter of its sanitised texels (so a target smaller than the gate is scaled up smoothly, and a non-finite stored
 * value never reaches the filter); at the gate's own size every pixel falls on a texel's centre and is read exactly. With DEPTH_OF_FIELD
 * defined it composites the depth-of-field layers first (COMPOSITE_GLSL).
 */
const PRESENT_VERTEX = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`
const PRESENT_FRAGMENT = /* glsl */ `
uniform highp sampler2D image;
varying vec2 vUv;
${CLIPPED_GLSL}
${SANITIZE_GLSL}
#ifdef DEPTH_OF_FIELD
${COMPOSITE_GLSL}
#endif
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
  vec4 texel = imageAt(vUv);
#ifdef DEPTH_OF_FIELD
  texel = composite(texel, vUv);
#endif
  if (imageClipped(texel)) {
    gl_FragColor = vec4(1.0); // display white: brighter than the image can hold
    return;
  }
  float coverage = clamp(texel.a, 0.0, 1.0);
  // Multisampled edges hold radiance times coverage: undo that before tone mapping, then blend over black (nothing seen).
  vec3 radiance = coverage > 0.0 ? texel.rgb / coverage : vec3(0.0);
  vec3 shown = radiance;
#ifdef TONE_MAPPING
  shown = toneMapping(shown);
#endif
  gl_FragColor = vec4(shown * coverage, 1.0);
  #include <colorspace_fragment>
}
`

/** The present pass's texture uniforms, cleared after each draw. */
const PRESENT_INPUTS = ['image', 'focusMask', 'nearLayer', 'farLayer'] as const

/** What the present pass composites, when depth of field ran (dof.ts). */
export type PresentLayers = DofLayers

export type CameraView = {
  readonly format: ImageFormat
  /**
   * The offscreen image, with a depth texture, (re)allocated to `width` by `height` pixels with `samples` MSAA samples (at most the format's)
   * only when one of these changes; null in the direct format.
   */
  image(width: number, height: number, samples: number): THREE.WebGLRenderTarget | null
  /** Frees the image (made again by the next `image`). */
  release(): void
  /**
   * Draws the image into the current viewport (the gate rectangle) with `exposure` (a multiplier on radiance), the renderer's tone mapping
   * and output colour space, compositing depth of field's `layers` when given. Where nothing was drawn it is black.
   */
  present(gl: THREE.WebGLRenderer, image: THREE.Texture, exposure: number, layers?: PresentLayers | null): void
  /**
   * For the browser tests: presents a one-pixel image holding `texel` (stored linear RGBA, which may be infinite or NaN) at `exposure` into
   * the canvas's bottom-left device pixel, reads that pixel back (display RGB, 0 to 255) and restores the renderer. The next frame redraws it.
   */
  probe(gl: THREE.WebGLRenderer, texel: readonly number[], exposure: number): [number, number, number]
  /**
   * For the browser tests: the linear RGBA the present pass composites (before exposure and tone mapping), over a rectangle of the image
   * (its own pixels, counted from the top left), rows from the top. Reads the GPU.
   */
  readLinear(gl: THREE.WebGLRenderer, image: THREE.WebGLRenderTarget, layers: PresentLayers | null, x: number, y: number, width: number, height: number): Float32Array
  dispose(): void
}

/** The camera view's resources for one renderer. Nothing here is created per frame. */
export function createCameraView(gl: THREE.WebGLRenderer): CameraView {
  const format = chooseImageFormat(gl)
  pipeline = format.kind === 'half-float' ? 'linear' : 'direct'
  let target: THREE.WebGLRenderTarget | null = null
  const material = (dof: boolean) =>
    new THREE.ShaderMaterial({
      name: dof ? 'camera-view-present-dof' : 'camera-view-present',
      uniforms: dof ? { image: { value: null }, focusMask: { value: null }, maskIsCoc: { value: 0 }, nearLayer: { value: null }, farLayer: { value: null } } : { image: { value: null } },
      defines: dof ? { DEPTH_OF_FIELD: 1 } : {},
      vertexShader: PRESENT_VERTEX,
      fragmentShader: PRESENT_FRAGMENT,
      depthTest: false,
      depthWrite: false,
    })
  const plain = material(false)
  const withDof = material(true)
  const quad = new THREE.Mesh(fullScreenTriangle(), plain)
  quad.frustumCulled = false
  const scene = new THREE.Scene()
  scene.add(quad)
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1)
  const bind = (image: THREE.Texture, layers: PresentLayers | null | undefined) => {
    const m = layers ? withDof : plain
    quad.material = m
    m.uniforms.image!.value = image
    if (layers) {
      m.uniforms.focusMask!.value = layers.mask
      m.uniforms.maskIsCoc!.value = layers.maskIsCoc ? 1 : 0
      m.uniforms.nearLayer!.value = layers.near
      m.uniforms.farLayer!.value = layers.far
    }
    return m
  }
  const unbind = (m: THREE.ShaderMaterial) => {
    for (let i = 0; i < PRESENT_INPUTS.length; i++) {
      const u = m.uniforms[PRESENT_INPUTS[i]!]
      if (u) u.value = null
    }
  }

  return {
    format,
    image(width, height, samples) {
      if (format.kind !== 'half-float') return null
      const s = Math.min(samples, format.samples)
      if (target && target.width === width && target.height === height && target.samples === s) return target
      target?.dispose()
      target?.depthTexture?.dispose()
      // The depth is a texture, written by three's multisample resolve (24-bit, as the multisampled buffer): depth of field reads it.
      const depthTexture = new THREE.DepthTexture(Math.max(1, width), Math.max(1, height), THREE.UnsignedIntType)
      depthTexture.minFilter = THREE.NearestFilter
      depthTexture.magFilter = THREE.NearestFilter
      target = new THREE.WebGLRenderTarget(Math.max(1, width), Math.max(1, height), {
        type: THREE.HalfFloatType,
        format: THREE.RGBAFormat,
        colorSpace: THREE.LinearSRGBColorSpace,
        depthBuffer: true,
        depthTexture,
        samples: s,
        minFilter: THREE.NearestFilter,
        magFilter: THREE.NearestFilter,
        generateMipmaps: false,
      })
      return target
    },
    release() {
      target?.depthTexture?.dispose()
      target?.dispose()
      target = null
    },
    present(renderer, image, exposure, layers) {
      const m = bind(image, layers)
      const previous = renderer.toneMappingExposure
      renderer.toneMappingExposure = exposure
      try {
        renderer.render(scene, camera)
      } finally {
        renderer.toneMappingExposure = previous
        unbind(m)
      }
    },
    probe(renderer, texel, exposure) {
      const data = new THREE.DataTexture(new Float32Array(texel.slice(0, 4)), 1, 1, THREE.RGBAFormat, THREE.FloatType)
      data.minFilter = THREE.NearestFilter
      data.magFilter = THREE.NearestFilter
      data.needsUpdate = true
      const ratio = renderer.getPixelRatio()
      const viewport = renderer.getViewport(new THREE.Vector4())
      const scissor = renderer.getScissor(new THREE.Vector4())
      const scissorTest = renderer.getScissorTest()
      const autoClear = renderer.autoClear
      const out = new Uint8Array(4)
      try {
        renderer.setRenderTarget(null)
        renderer.autoClear = false
        renderer.setViewport(0, 0, 1 / ratio, 1 / ratio)
        renderer.setScissor(0, 0, 1 / ratio, 1 / ratio)
        renderer.setScissorTest(true)
        this.present(renderer, data, exposure)
        const context = renderer.getContext()
        context.readPixels(0, 0, 1, 1, context.RGBA, context.UNSIGNED_BYTE, out)
      } finally {
        renderer.setViewport(viewport)
        renderer.setScissor(scissor)
        renderer.setScissorTest(scissorTest)
        renderer.autoClear = autoClear
        data.dispose()
      }
      return [out[0]!, out[1]!, out[2]!]
    },
    readLinear(renderer, image, layers, x, y, width, height) {
      // A float target the size of the rectangle; the pass's viewport is placed so that the whole image falls on it at its own size.
      const into = new THREE.WebGLRenderTarget(width, height, { type: THREE.FloatType, format: THREE.RGBAFormat, depthBuffer: false })
      into.viewport.set(-x, -(image.height - y - height), image.width, image.height)
      const previous = renderer.getRenderTarget()
      const autoClear = renderer.autoClear
      const raw = new Float32Array(width * height * 4)
      const m = bind(image.texture, layers)
      try {
        renderer.autoClear = false
        renderer.setRenderTarget(into)
        // Rendering into a target: three applies no tone mapping or exposure, and writes linear values.
        renderer.render(scene, camera)
        renderer.readRenderTargetPixels(into, 0, 0, width, height, raw)
      } finally {
        unbind(m)
        renderer.setRenderTarget(previous)
        renderer.autoClear = autoClear
        into.dispose()
      }
      const out = new Float32Array(raw.length)
      for (let r = 0; r < height; r++) out.set(raw.subarray((height - 1 - r) * width * 4, (height - r) * width * 4), r * width * 4)
      return out
    },
    dispose() {
      this.release()
      quad.geometry.dispose()
      plain.dispose()
      withDof.dispose()
    },
  }
}
