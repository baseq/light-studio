import * as THREE from 'three'
import { createMeter, EDITOR_ONLY } from './metering'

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

  it("given a view's size, keeps that view's aspect (the editor view in split, or the camera's sensor), not the canvas's", () => {
    const { gl, calls } = fakeRenderer(1600, 900)
    const frame = createMeter(gl, 256)!.capture(new THREE.Scene(), new THREE.PerspectiveCamera(), { width: 1600, height: 450 })
    expect([frame.width, frame.height]).toEqual([256, 72])
    expect(calls[0]?.target).toMatchObject({ width: 256, height: 72 })
    const full = createMeter(gl)!.capture(new THREE.Scene(), new THREE.PerspectiveCamera(), { width: 900, height: 600 })
    expect([full.width, full.height]).toEqual([900, 600])
  })

  it.each([
    // The editor view filling a 1440 x 900 window (the stage screen): 410 x 256, not 256 x 160.
    ['a wide view', 1440, 900, 410, 256],
    ['a tall view', 834, 1194, 256, 367],
    ['a square view', 500, 500, 256, 256],
    // The camera's 3:2 sensor.
    ['a 3:2 sensor', 3600, 2400, 384, 256],
  ])('given a short side as well, keeps at least that many pixels on the short side: %s', (_name, w, h, expectW, expectH) => {
    // Auto's samples across the view's height stay as dense as before the view widened, so a small bright source (a sun of a few pixels)
    // moves the average no more as the view turns by a pixel.
    const { gl, calls } = fakeRenderer(w, h)
    const frame = createMeter(gl, 256, 256)!.capture(new THREE.Scene(), new THREE.PerspectiveCamera())
    expect([frame.width, frame.height]).toEqual([expectW, expectH])
    expect(calls[0]?.target).toMatchObject({ width: expectW, height: expectH })
  })

  it('leaves editor-only objects out of the render and shows them again after', () => {
    const { gl } = fakeRenderer(16, 16)
    const scene = new THREE.Scene()
    const helper = new THREE.Group()
    helper.userData[EDITOR_ONLY] = true
    scene.add(helper)
    let seen: boolean | undefined
    ;(gl as unknown as { render: () => void }).render = () => void (seen = helper.visible)
    createMeter(gl, 16)!.capture(scene, new THREE.PerspectiveCamera())
    expect(seen).toBe(false)
    expect(helper.visible).toBe(true)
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
