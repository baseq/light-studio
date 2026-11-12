import * as THREE from 'three'

/**
 * The camera view's image chain. Each frame the scene is rendered through the active camera into an offscreen target of scene-linear
 * radiance (`renderImage`), then drawn into the sensor gate's rectangle on the canvas (`present`).
 *
 *   scene --renderImage--> image (half-float, linear, no exposure, no tone mapping; alpha = coverage)
 *         --[passes: depth of field comes here (Task 5)]-->
 *         --present--> canvas (exposure, tone mapping, sRGB; Task 6 replaces this pass with the display pass)
 *
 * The target's alpha is coverage: what the scene draws (geometry, an image background) writes 1, empty space against a plain-colour
 * background stays 0 and is shown in that colour, untouched, as the editor view shows it.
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
 * The best image format this renderer offers: half float when a half-float colour attachment is renderable (EXT_color_buffer_half_float or
 * EXT_color_buffer_float), with 4 samples when the GPU can multisample RGBA16F; otherwise none (rendered directly), with one console warning.
 */
export function chooseImageFormat(gl: THREE.WebGLRenderer): ImageFormat {
  const renderable = gl.capabilities.isWebGL2 && (gl.extensions.has('EXT_color_buffer_half_float') || gl.extensions.has('EXT_color_buffer_float'))
  if (!renderable) {
    if (!warned) {
      warned = true
      console.warn('Light Studio: half-float render targets are not available; the camera view is drawn directly, without an offscreen image.')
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

/** The largest finite half-float value: an overflowed (infinite) pixel is read as this. */
const HALF_MAX = 65504

/**
 * The present pass's shader: exposure and tone mapping come from three's own chunks, through the renderer's `toneMapping` and
 * `toneMappingExposure` (the same curve and the same exposure placement as the editor view), then three's output transfer (sRGB).
 */
const PRESENT_VERTEX = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`
const PRESENT_FRAGMENT = /* glsl */ `
uniform sampler2D image;
uniform vec3 background;
varying vec2 vUv;
void main() {
  vec4 texel = texture2D(image, vUv);
  float coverage = clamp(texel.a, 0.0, 1.0);
  // Multisampled edges hold radiance times coverage: undo that before tone mapping, then blend over the background.
  vec3 radiance = coverage > 0.0 ? min(texel.rgb / coverage, vec3(${HALF_MAX.toFixed(1)})) : vec3(0.0);
  vec3 shown = radiance;
#ifdef TONE_MAPPING
  shown = toneMapping(shown);
#endif
  gl_FragColor = vec4(mix(background, shown, coverage), 1.0);
  #include <colorspace_fragment>
}
`

export type CameraView = {
  readonly format: ImageFormat
  /** The offscreen image, (re)allocated to `width` by `height` device pixels only when that changes; null in the direct format. */
  image(width: number, height: number): THREE.WebGLRenderTarget | null
  /**
   * Draws the image into the current viewport (the gate rectangle) with `exposure` (a multiplier on radiance), the renderer's tone mapping
   * and output colour space. `background` (linear, working space) shows where nothing was drawn.
   */
  present(gl: THREE.WebGLRenderer, image: THREE.Texture, exposure: number, background: THREE.Color): void
  dispose(): void
}

/** The camera view's resources for one renderer. Nothing here is created per frame. */
export function createCameraView(gl: THREE.WebGLRenderer): CameraView {
  const format = chooseImageFormat(gl)
  let target: THREE.WebGLRenderTarget | null = null
  const material = new THREE.ShaderMaterial({
    name: 'camera-view-present',
    uniforms: { image: { value: null }, background: { value: new THREE.Color() } },
    vertexShader: PRESENT_VERTEX,
    fragmentShader: PRESENT_FRAGMENT,
    depthTest: false,
    depthWrite: false,
  })
  const quad = new THREE.Mesh(fullScreenTriangle(), material)
  quad.frustumCulled = false
  const scene = new THREE.Scene()
  scene.add(quad)
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1)

  return {
    format,
    image(width, height) {
      if (format.kind !== 'half-float') return null
      if (target && target.width === width && target.height === height) return target
      target?.dispose()
      target = new THREE.WebGLRenderTarget(Math.max(1, width), Math.max(1, height), {
        type: THREE.HalfFloatType,
        format: THREE.RGBAFormat,
        colorSpace: THREE.LinearSRGBColorSpace,
        depthBuffer: true,
        samples: format.samples,
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
        generateMipmaps: false,
      })
      return target
    },
    present(renderer, image, exposure, background) {
      material.uniforms.image!.value = image
      ;(material.uniforms.background!.value as THREE.Color).copy(background)
      const previous = renderer.toneMappingExposure
      renderer.toneMappingExposure = exposure
      try {
        renderer.render(scene, camera)
      } finally {
        renderer.toneMappingExposure = previous
        material.uniforms.image!.value = null
      }
    },
    dispose() {
      target?.dispose()
      target = null
      quad.geometry.dispose()
      material.dispose()
    },
  }
}
