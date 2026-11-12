import * as THREE from 'three'
import { createMeter } from './metering'

/** Just enough renderer for `capture`: a drawing buffer of the given size, no real drawing. */
function fakeRenderer(width: number, height: number, pixels?: (x: number, y: number) => [number, number, number, number]) {
  const calls: { target: { width: number; height: number } | null; clearAlpha: number }[] = []
  let target: { width: number; height: number } | null = null
  const clear = { color: new THREE.Color(0x336699), alpha: 1 }
  const gl = {
    capabilities: { isWebGL2: true },
    extensions: { has: () => true },
    toneMapping: THREE.NoToneMapping,
    toneMappingExposure: 1,
    getDrawingBufferSize: (v: THREE.Vector2) => v.set(width, height),
    getRenderTarget: () => null,
    setRenderTarget: (t: { width: number; height: number } | null) => void (target = t),
    getClearColor: (c: THREE.Color) => c.copy(clear.color),
    getClearAlpha: () => clear.alpha,
    setClearColor: (c: THREE.ColorRepresentation, a = 1) => {
      clear.color.set(c)
      clear.alpha = a
    },
    clear: () => {},
    render: () => void calls.push({ target, clearAlpha: clear.alpha }),
    // Fills the buffer as a float target would hold the frame (rows from the bottom; the fakes are symmetric enough not to care).
    readRenderTargetPixels: (rt: { width: number }, x: number, y: number, w: number, h: number, out: Float32Array) => {
      if (!pixels) return
      for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) out.set(pixels(x + i, y + j), (j * w + i) * 4)
      void rt
    },
  }
  return { gl: gl as unknown as THREE.WebGLRenderer, calls, clear }
}

describe('the frame average', () => {
  it('is over covered pixels only: a frame half ground and half empty space reads as the ground', () => {
    // Left half covered at luminance 2, right half cleared (alpha 0).
    const { gl } = fakeRenderer(64, 32, (x) => (x < 32 ? [2, 2, 2, 1] : [0, 0, 0, 0]))
    const frame = createMeter(gl, 64)!.capture(new THREE.Scene(), new THREE.PerspectiveCamera())
    expect(frame.averageLuminance()).toBeCloseTo(2, 6)
  })

  it('is null when nothing is covered', () => {
    const { gl } = fakeRenderer(16, 16, () => [0, 0, 0, 0])
    expect(createMeter(gl, 16)!.capture(new THREE.Scene(), new THREE.PerspectiveCamera()).averageLuminance()).toBeNull()
  })

  it('renders with the clear alpha at 0, so empty space is told from geometry, and restores the clear colour after', () => {
    const { gl, calls, clear } = fakeRenderer(16, 16)
    createMeter(gl, 16)!.capture(new THREE.Scene(), new THREE.PerspectiveCamera())
    expect(calls[0]?.clearAlpha).toBe(0)
    expect(clear.alpha).toBe(1)
    expect(clear.color.getHex()).toBe(0x336699)
  })

  it('reads a single point as before, covered or not', () => {
    const { gl } = fakeRenderer(16, 16, () => [1, 1, 1, 0])
    expect(createMeter(gl)!.capture(new THREE.Scene(), new THREE.PerspectiveCamera()).luminanceAt(3, 3)).toBeCloseTo(1, 6)
  })
})

describe('the averaging meter target', () => {
  it.each([
    ['landscape', 1600, 900, 256, 144],
    ['portrait', 800, 1280, 160, 256],
    ['square', 500, 500, 256, 256],
  ])('keeps the %s canvas aspect with 256 pixels on the long side', (_name, w, h, expectW, expectH) => {
    const { gl, calls } = fakeRenderer(w, h)
    const meter = createMeter(gl, 256)!
    const frame = meter.capture(new THREE.Scene(), new THREE.PerspectiveCamera())
    expect([frame.width, frame.height]).toEqual([expectW, expectH])
    expect(calls[0]?.target).toMatchObject({ width: expectW, height: expectH })
    expect(Math.abs(frame.width / frame.height - w / h)).toBeLessThan(0.01)
  })

  it('without a long side it follows the drawing buffer, for the per-point reads', () => {
    const { gl } = fakeRenderer(1600, 900)
    const frame = createMeter(gl)!.capture(new THREE.Scene(), new THREE.PerspectiveCamera())
    expect([frame.width, frame.height]).toEqual([1600, 900])
  })

  it('is null without float render targets', () => {
    const { gl } = fakeRenderer(10, 10)
    ;(gl.extensions as unknown as { has(): boolean }).has = () => false
    expect(createMeter(gl, 256)).toBeNull()
  })
})
