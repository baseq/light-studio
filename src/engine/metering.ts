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
 * no tone mapping, no exposure, no output colour conversion, and without the editor-only objects. Returns
 * null when float render targets are unavailable. The target is created on first use and resized to follow the canvas.
 */
export function createMeter(gl: THREE.WebGLRenderer): Meter | null {
  if (!floatTargetsSupported(gl)) return null
  let target: THREE.WebGLRenderTarget | null = null
  const size = new THREE.Vector2()
  const one = new Float32Array(4)

  return {
    capture(scene, camera) {
      gl.getDrawingBufferSize(size)
      const width = Math.max(1, Math.floor(size.x))
      const height = Math.max(1, Math.floor(size.y))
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
        scene.background = null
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
