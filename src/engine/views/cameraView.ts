import * as THREE from 'three'
import type { DofLayers } from '../effects/dof'
import { createDisplayMaterial, createFalseColourProbeMaterial, DISPLAY_INPUTS, OUTPUT_DISPLAY, OUTPUT_LINEAR, OUTPUT_SIGNAL } from '../effects/display'

/**
 * The camera view's image chain. Each frame the scene is rendered through the active camera into an offscreen target of scene-linear
 * radiance (`renderImage`), then drawn into the sensor gate's rectangle on the canvas (`present`).
 *
 *   scene --renderImage--> image (half-float, linear, no exposure, no tone mapping; alpha = coverage)
 *         --[depth of field's passes]-->
 *         --present (the display pass, effects/display.ts)--> canvas (composite, exposure, ACES Filmic, sRGB, optional false colour)
 *
 * The target's alpha is coverage: what the scene draws (geometry, an image background) writes 1, empty space against a plain-colour
 * (or hidden) background stays 0. A camera sees nothing there: it is shown black.
 *
 * Half float holds at most 65504. A stored value at or above `CLIP_LEVEL` (or not finite: an overflow, or a NaN made from one) says the true
 * radiance is unknown and at least that bright; such a pixel is shown as display white, and red in false colour (see `CLIPPED_GLSL`).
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

export { CLIP_LEVEL, CLIPPED_GLSL } from '../effects/display'

/** What the present pass composites, when depth of field ran (dof.ts). */
export type PresentLayers = DofLayers

export type CameraView = {
  /** Internal: the display pass in a read-back mode (linear or signal) over a rectangle of the image. */
  readPass(gl: THREE.WebGLRenderer, image: THREE.WebGLRenderTarget, layers: PresentLayers | null, exposure: number, output: number, x: number, y: number, width: number, height: number): Float32Array
  readonly format: ImageFormat
  /**
   * The offscreen image, with a depth texture, (re)allocated to `width` by `height` pixels with `samples` MSAA samples (at most the format's)
   * only when one of these changes; null in the direct format.
   */
  image(width: number, height: number, samples: number): THREE.WebGLRenderTarget | null
  /** Frees the image (made again by the next `image`). */
  release(): void
  /** How many times `image` has made a new target (for the browser tests: a restored context must not reallocate it). */
  readonly allocations: number
  /**
   * The display pass: draws the image into the current viewport (the gate rectangle) with `exposure` (a multiplier on radiance), ACES Filmic
   * and the sRGB transfer, compositing depth of field's `layers` when given, in false colour when `falseColour`. Where nothing was drawn it
   * is black. Leaves the renderer's tone mapping and exposure alone (the pass does its own).
   */
  present(gl: THREE.WebGLRenderer, image: THREE.Texture, exposure: number, layers?: PresentLayers | null, falseColour?: boolean): void
  /**
   * For the browser tests: presents a one-pixel image holding `texel` (stored linear RGBA, which may be infinite or NaN) at `exposure` into
   * the canvas's bottom-left device pixel, reads that pixel back (display RGB, 0 to 255) and restores the renderer. The next frame redraws it.
   */
  probe(gl: THREE.WebGLRenderer, texel: readonly number[], exposure: number): [number, number, number]
  /**
   * For the browser tests: the display pass over a one-row image of `texels` (stored linear RGBA each) at `exposure`, drawn into a target of
   * its own (the canvas is untouched): the display bytes (RGBA, 0 to 255, one pixel per texel) with or without false colour, or, for
   * 'signal', each pixel's false-colour signal (percent) and clip mark (1 or 0) as floats [signal, clipped, 0, 1].
   */
  probeRow(gl: THREE.WebGLRenderer, texels: readonly (readonly number[])[], exposure: number, output: 'display' | 'false-colour' | 'signal'): number[]
  /** For the browser tests: the shader's band lookup alone for each signal (percent): display bytes RGBA. */
  probeBands(gl: THREE.WebGLRenderer, signals: readonly number[]): number[]
  /**
   * For the browser tests: the linear RGBA the present pass composites (before exposure and tone mapping), over a rectangle of the image
   * (its own pixels, counted from the top left), rows from the top. Reads the GPU.
   */
  readLinear(gl: THREE.WebGLRenderer, image: THREE.WebGLRenderTarget, layers: PresentLayers | null, x: number, y: number, width: number, height: number): Float32Array
  /** For the browser tests: like `readLinear`, the false-colour signal (percent) and clip mark (1 or 0) per pixel at `exposure`, as [signal, clipped, 0, 1]. */
  readSignal(gl: THREE.WebGLRenderer, image: THREE.WebGLRenderTarget, layers: PresentLayers | null, exposure: number, x: number, y: number, width: number, height: number): Float32Array
  dispose(): void
}

/** The camera view's resources for one renderer. Nothing here is created per frame. */
export function createCameraView(gl: THREE.WebGLRenderer): CameraView {
  const format = chooseImageFormat(gl)
  pipeline = format.kind === 'half-float' ? 'linear' : 'direct'
  let target: THREE.WebGLRenderTarget | null = null
  let allocations = 0
  // Two programs: the display pass without and with depth of field's composite (false colour is a uniform of both).
  const plain = createDisplayMaterial(false)
  const withDof = createDisplayMaterial(true)
  let bandProbe: THREE.ShaderMaterial | null = null
  const quad = new THREE.Mesh(fullScreenTriangle(), plain)
  quad.frustumCulled = false
  const scene = new THREE.Scene()
  scene.add(quad)
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1)
  const bind = (image: THREE.Texture, layers: PresentLayers | null | undefined, exposure: number, falseColour: boolean, output: number) => {
    const m = layers ? withDof : plain
    quad.material = m
    m.uniforms.image!.value = image
    m.uniforms.exposure!.value = exposure
    m.uniforms.falseColour!.value = falseColour
    m.uniforms.outputMode!.value = output
    if (layers) {
      m.uniforms.focusMask!.value = layers.mask
      m.uniforms.maskIsCoc!.value = layers.maskIsCoc ? 1 : 0
      m.uniforms.nearLayer!.value = layers.near
      m.uniforms.farLayer!.value = layers.far
    }
    return m
  }
  const unbind = (m: THREE.ShaderMaterial) => {
    for (let i = 0; i < DISPLAY_INPUTS.length; i++) {
      const u = m.uniforms[DISPLAY_INPUTS[i]!]
      if (u) u.value = null
    }
  }
  /** Draws the quad (with its current material) into a one-row target of `n` pixels and reads it back. */
  const drawRow = (renderer: THREE.WebGLRenderer, n: number, float: boolean): number[] => {
    const into = new THREE.WebGLRenderTarget(n, 1, { type: float ? THREE.FloatType : THREE.UnsignedByteType, format: THREE.RGBAFormat, depthBuffer: false })
    const previous = renderer.getRenderTarget()
    const autoClear = renderer.autoClear
    const out = float ? new Float32Array(n * 4) : new Uint8Array(n * 4)
    try {
      renderer.autoClear = false
      renderer.setRenderTarget(into)
      renderer.render(scene, camera)
      renderer.readRenderTargetPixels(into, 0, 0, n, 1, out)
    } finally {
      renderer.setRenderTarget(previous)
      renderer.autoClear = autoClear
      into.dispose()
    }
    return Array.from(out)
  }
  const rowTexture = (values: readonly (readonly number[])[]) => {
    const data = new Float32Array(values.length * 4)
    values.forEach((v, i) => data.set(v.slice(0, 4), i * 4))
    const t = new THREE.DataTexture(data, values.length, 1, THREE.RGBAFormat, THREE.FloatType)
    t.minFilter = THREE.NearestFilter
    t.magFilter = THREE.NearestFilter
    t.needsUpdate = true
    return t
  }

  return {
    format,
    get allocations() {
      return allocations
    },
    image(width, height, samples) {
      if (format.kind !== 'half-float') return null
      const s = Math.min(samples, format.samples)
      if (target && target.width === width && target.height === height && target.samples === s) return target
      target?.dispose()
      target?.depthTexture?.dispose()
      allocations++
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
    present(renderer, image, exposure, layers, falseColour = false) {
      const m = bind(image, layers, exposure, falseColour, OUTPUT_DISPLAY)
      try {
        renderer.render(scene, camera)
      } finally {
        unbind(m)
      }
    },
    probe(renderer, texel, exposure) {
      const data = rowTexture([texel])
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
    probeRow(renderer, texels, exposure, output) {
      const data = rowTexture(texels)
      const m = bind(data, null, exposure, output === 'false-colour', output === 'signal' ? OUTPUT_SIGNAL : OUTPUT_DISPLAY)
      try {
        return drawRow(renderer, texels.length, output === 'signal')
      } finally {
        unbind(m)
        data.dispose()
      }
    },
    probeBands(renderer, signals) {
      const data = rowTexture(signals.map((s) => [s, 0, 0, 1]))
      bandProbe ??= createFalseColourProbeMaterial()
      bandProbe.uniforms.signals!.value = data
      quad.material = bandProbe
      try {
        return drawRow(renderer, signals.length, false)
      } finally {
        bandProbe.uniforms.signals!.value = null
        quad.material = plain
        data.dispose()
      }
    },
    readLinear(renderer, image, layers, x, y, width, height) {
      return this.readPass(renderer, image, layers, 1, OUTPUT_LINEAR, x, y, width, height)
    },
    readSignal(renderer, image, layers, exposure, x, y, width, height) {
      return this.readPass(renderer, image, layers, exposure, OUTPUT_SIGNAL, x, y, width, height)
    },
    readPass(renderer: THREE.WebGLRenderer, image: THREE.WebGLRenderTarget, layers: PresentLayers | null, exposure: number, output: number, x: number, y: number, width: number, height: number) {
      // A float target the size of the rectangle; the pass's viewport is placed so that the whole image falls on it at its own size.
      const into = new THREE.WebGLRenderTarget(width, height, { type: THREE.FloatType, format: THREE.RGBAFormat, depthBuffer: false })
      into.viewport.set(-x, -(image.height - y - height), image.width, image.height)
      const previous = renderer.getRenderTarget()
      const autoClear = renderer.autoClear
      const raw = new Float32Array(width * height * 4)
      // Never false colour: the linear composite (metering and the tests' luminance reads see scene-linear values), or the signal.
      const m = bind(image.texture, layers, exposure, false, output)
      try {
        renderer.autoClear = false
        renderer.setRenderTarget(into)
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
      bandProbe?.dispose()
    },
  }
}
