import * as THREE from 'three'

/** Objects with this `userData` flag (editor helpers, the gizmo, the grid, the work light) are left out of a metered render. */
export const EDITOR_ONLY = 'editorOnly'

/** Rec. 709 luminance weights, applied to linear RGB. */
const LUMA = [0.2126, 0.7152, 0.0722] as const

/** One rendered frame of linear scene radiance, before exposure and tone mapping. */
export type MeterFrame = {
  width: number
  height: number
  /** Linear luminance (Rec. 709) of the pixel at `x`, `y`, counted from the top left. Reads the GPU. */
  luminanceAt(x: number, y: number): number
  /** Mean linear luminance over the whole frame. Non-finite pixels count as 0. Reads the GPU. */
  averageLuminance(): number
}

export type Meter = {
  /** Renders `scene` as seen by `camera` into the float target (without editor objects) and returns the frame. */
  capture(scene: THREE.Scene, camera: THREE.Camera): MeterFrame
  dispose(): void
}

export function floatTargetsSupported(gl: THREE.WebGLRenderer): boolean {
  return gl.capabilities.isWebGL2 && gl.extensions.has('EXT_color_buffer_float')
}

function luminance(rgba: Float32Array, i: number): number {
  const l = LUMA[0] * (rgba[i] as number) + LUMA[1] * (rgba[i + 1] as number) + LUMA[2] * (rgba[i + 2] as number)
  return Number.isFinite(l) ? l : 0
}

/**
 * A meter that renders with the given renderer into a RGBA float target the size of its drawing buffer:
 * no tone mapping, no exposure, no output colour conversion, and without the editor-only objects or a plain-colour background (an image background is metered). Returns
 * null when float render targets are unavailable. The target is created on first use and resized to follow the canvas, or, given
 * `longSide`, has that many pixels on its long side at the canvas's aspect (a cheap frame average that is all the samples of a small render).
 */
export function createMeter(gl: THREE.WebGLRenderer, longSide?: number): Meter | null {
  if (!floatTargetsSupported(gl)) return null
  let target: THREE.WebGLRenderTarget | null = null
  const size = new THREE.Vector2()
  const one = new Float32Array(4)

  return {
    capture(scene, camera) {
      gl.getDrawingBufferSize(size)
      // Given `longSide`, the target keeps the canvas's aspect (so every sample covers the same screen area) with that many pixels on its long side.
      const scale = longSide ? longSide / Math.max(size.x, size.y, 1) : 1
      const width = Math.max(1, Math.round(size.x * scale))
      const height = Math.max(1, Math.round(size.y * scale))
      if (!target || target.width !== width || target.height !== height) {
        target?.dispose()
        target = new THREE.WebGLRenderTarget(width, height, { type: THREE.FloatType, format: THREE.RGBAFormat, depthBuffer: true, samples: 0 })
      }
      const rt = target
      const hidden: THREE.Object3D[] = []
      scene.traverse((o) => {
        if (o.userData[EDITOR_ONLY] === true && o.visible) {
          o.visible = false
          hidden.push(o)
        }
      })
      const previous = { rt: gl.getRenderTarget(), tone: gl.toneMapping, exposure: gl.toneMappingExposure, background: scene.background }
      try {
        gl.toneMapping = THREE.NoToneMapping
        gl.toneMappingExposure = 1
        // The sky an image gives is part of what is seen, at its calibrated intensity; a plain colour (the neutral grey of source none, the hidden
        // background) is not light and is left out.
        if (!(scene.background as THREE.Texture | null)?.isTexture) scene.background = null
        gl.setRenderTarget(rt)
        gl.clear()
        gl.render(scene, camera)
      } finally {
        gl.setRenderTarget(previous.rt)
        gl.toneMapping = previous.tone
        gl.toneMappingExposure = previous.exposure
        scene.background = previous.background
        for (const o of hidden) o.visible = true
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
          let sum = 0
          for (let i = 0; i < all.length; i += 4) sum += luminance(all, i)
          return sum / (width * height)
        },
      }
    },
    dispose() {
      target?.dispose()
      target = null
    },
  }
}

/** What the viewport offers to the rest of the app: metering the frame as it would be drawn, and a callback after a frame is. */
export type MeterProbe = {
  /** Mean linear luminance of the view without editor objects and without a plain-colour background (an image background is included), or null when float targets are unavailable. */
  average(): number | null
  /** Runs `callback` once, after the next frame is rendered, and asks for that frame. */
  afterNextFrame(callback: () => void): void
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

/** The average luminance of the current view (nits, linear, before exposure), or null when it cannot be metered (no canvas, no float targets). */
export function meterAverageLuminance(): number | null {
  return probe?.average() ?? null
}

/** Runs `callback` after the next rendered frame and returns true; returns false (and does not run it) when there is no canvas. */
export function afterNextFrame(callback: () => void): boolean {
  if (!probe) return false
  probe.afterNextFrame(callback)
  return true
}
