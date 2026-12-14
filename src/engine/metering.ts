import * as THREE from 'three'
import { averageCoveredLuminance, luminanceOf } from '../core/light/luminance'
import type { CameraNode } from '../core/schema/types'
import { hideEditorOnly, hideFlagged, NOT_METERED, showHidden } from './editorOnly'

export { EDITOR_ONLY, NOT_METERED } from './editorOnly'

/** One rendered frame of linear scene radiance, before exposure and tone mapping. */
export type MeterFrame = {
  width: number
  height: number
  /** Linear luminance (Rec. 709) of the pixel at `x`, `y`, counted from the top left. Reads the GPU. */
  luminanceAt(x: number, y: number): number
  /**
   * Mean linear luminance over the covered pixels: scene geometry and an image background. Empty space against a plain background is left
   * out (not counted as black); null when nothing is covered. Non-finite pixels count as 0. Reads the GPU.
   */
  averageLuminance(): number | null
}

export type Meter = {
  /**
   * Renders `scene` as seen by `camera` into the float target (without editor objects) and returns the frame. `view` is the size in pixels
   * of the view being metered (its shape is kept); without it, the canvas's drawing buffer.
   */
  capture(scene: THREE.Scene, camera: THREE.Camera, view?: { width: number; height: number }): MeterFrame
  dispose(): void
}

export function floatTargetsSupported(gl: THREE.WebGLRenderer): boolean {
  return gl.capabilities.isWebGL2 && gl.extensions.has('EXT_color_buffer_float')
}

const luminance = (rgba: Float32Array, i: number): number => luminanceOf(rgba[i] as number, rgba[i + 1] as number, rgba[i + 2] as number)

/**
 * A meter that renders with the given renderer into a RGBA float target the size of its drawing buffer:
 * no tone mapping, no exposure, no output colour conversion, and without the editor-only objects, the unmetered ones (a soft box's body: `NOT_METERED`) or a plain-colour background (an image background is metered),
 * cleared to alpha 0 so the frame average can leave out what nothing covers. Returns
 * null when float render targets are unavailable. The target is created on first use and resized to follow the canvas, or, given
 * `longSide`, has that many pixels on its long side at the canvas's aspect, or more where `minShortSide` asks for that many on the short side
 * (a cheap frame average that is all the samples of a small render).
 */
export function createMeter(gl: THREE.WebGLRenderer, longSide?: number, minShortSide = 0): Meter | null {
  if (!floatTargetsSupported(gl)) return null
  let target: THREE.WebGLRenderTarget | null = null
  const size = new THREE.Vector2()
  const one = new Float32Array(4)
  const clearColor = new THREE.Color()
  const hidden: THREE.Object3D[] = []

  return {
    capture(scene, camera, view) {
      if (view) size.set(view.width, view.height)
      else gl.getDrawingBufferSize(size)
      // Given `longSide`, the target keeps the view's aspect (so every sample covers the same screen area) with that many pixels on its long side,
      // and at least `minShortSide` on its short side (a wide view keeps its samples as dense across its height as a squarer one).
      const scale = longSide ? Math.max(longSide / Math.max(size.x, size.y, 1), minShortSide / Math.max(Math.min(size.x, size.y), 1)) : 1
      const width = Math.max(1, Math.round(size.x * scale))
      const height = Math.max(1, Math.round(size.y * scale))
      if (!target || target.width !== width || target.height !== height) {
        target?.dispose()
        target = new THREE.WebGLRenderTarget(width, height, { type: THREE.FloatType, format: THREE.RGBAFormat, depthBuffer: true, samples: 0 })
      }
      const rt = target
      hideEditorOnly(scene, hidden)
      hideFlagged(scene, NOT_METERED, hidden)
      const previous = { rt: gl.getRenderTarget(), tone: gl.toneMapping, exposure: gl.toneMappingExposure, background: scene.background, clearAlpha: gl.getClearAlpha() }
      gl.getClearColor(clearColor)
      try {
        gl.toneMapping = THREE.NoToneMapping
        gl.toneMappingExposure = 1
        // Cleared to alpha 0: what the scene draws (geometry, an image background) writes alpha 1, so a pixel's alpha says whether it is covered.
        gl.setClearColor(0x000000, 0)
        // The sky an image gives is part of what is seen, at its calibrated intensity; a plain colour (the neutral grey of source none, the hidden
        // background) is not light and is left out.
        if (!(scene.background as THREE.Texture | null)?.isTexture) scene.background = null
        gl.setRenderTarget(rt)
        gl.clear()
        gl.render(scene, camera)
      } finally {
        gl.setRenderTarget(previous.rt)
        gl.setClearColor(clearColor, previous.clearAlpha)
        gl.toneMapping = previous.tone
        gl.toneMappingExposure = previous.exposure
        scene.background = previous.background
        showHidden(hidden)
      }
      return {
        width,
        height,
        luminanceAt(x, y) {
          const px = Math.min(width - 1, Math.max(0, Math.floor(x)))
          const py = Math.min(height - 1, Math.max(0, Math.floor(y)))
          // Pixel rows are read from the bottom.
          gl.readRenderTargetPixels(rt, px, height - 1 - py, 1, 1, one)
          return luminance(one, 0)
        },
        averageLuminance() {
          const all = new Float32Array(width * height * 4)
          gl.readRenderTargetPixels(rt, 0, 0, width, height, all)
          return averageCoveredLuminance(all)
        },
      }
    },
    dispose() {
      target?.dispose()
      target = null
    },
  }
}

/** Which view a metering read is for: the editor view (at the viewer exposure) or the active camera's view (always Lit, real materials). */
export type MeterView = 'editor' | 'camera'

/** What the viewport offers to the rest of the app: metering the frame as it would be drawn, and a callback after a frame is. */
export type MeterProbe = {
  /**
   * Mean linear luminance of the covered part of `view` (scene geometry and an image background; editor objects and empty space against a
   * plain-colour background are left out), or null when float targets are unavailable, nothing is covered, or, for the camera view, there
   * is no camera or the scene's lights are not in the scene (the editor layout in Layout view, no view Lit, unless a camera's Auto asked
   * for them: see `litSceneMounted`). A null is never a reading; callers must not treat it as a dark scene. The camera view is what
   * `camera` sees (a camera node resolved for the active shot), or the active camera's when it is not given; over the sensor gate only,
   * before depth of field.
   */
  average(view: MeterView, camera?: CameraNode): number | null
  /**
   * Runs `callback` once, after the next frame is rendered, and asks for that frame; `editorOnly`: as a frame the camera view does not need
   * (it presents its kept image unless something else asks for it to be drawn).
   */
  afterNextFrame(callback: () => void, editorOnly?: boolean): void
  /** Whether this renderer can meter at all (float render targets); taken as true when not given. */
  supported?(): boolean
}

let probe: MeterProbe | null = null

/** Set by the component inside the canvas that owns the renderer; null when there is no canvas. */
export function setMeterProbe(next: MeterProbe | null): void {
  probe = next
}

/** True while a canvas is mounted that can be metered and asked for frames. */
export function hasMeterProbe(): boolean {
  return probe !== null
}

/**
 * The average luminance of the covered part of a view (nits, linear, before exposure), or null when it cannot be metered (no canvas, no float
 * targets, nothing covered, no camera or no lights in the scene for the camera view). See `MeterProbe.average`.
 */
export function meterAverageLuminance(view: MeterView, camera?: CameraNode): number | null {
  return probe?.average(view, camera) ?? null
}

/** True when a canvas is mounted whose renderer can meter (float render targets): a null reading then means nothing to meter. */
export function meterSupported(): boolean {
  return probe !== null && (probe.supported?.() ?? true)
}

/** Runs `callback` after the next rendered frame and returns true; returns false (and does not run it) when there is no canvas. */
export function afterNextFrame(callback: () => void, editorOnly = false): boolean {
  if (!probe) return false
  probe.afterNextFrame(callback, editorOnly)
  return true
}
