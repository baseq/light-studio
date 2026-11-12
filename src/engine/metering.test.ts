import * as THREE from 'three'
import { createMeter } from './metering'

/** Just enough renderer for `capture`: a drawing buffer of the given size, no real drawing. */
function fakeRenderer(width: number, height: number) {
  const calls: { target: { width: number; height: number } | null }[] = []
  let target: { width: number; height: number } | null = null
  const gl = {
    capabilities: { isWebGL2: true },
    extensions: { has: () => true },
    toneMapping: THREE.NoToneMapping,
    toneMappingExposure: 1,
    getDrawingBufferSize: (v: THREE.Vector2) => v.set(width, height),
    getRenderTarget: () => null,
    setRenderTarget: (t: { width: number; height: number } | null) => void (target = t),
    clear: () => {},
    render: () => void calls.push({ target }),
    readRenderTargetPixels: () => {},
  }
  return { gl: gl as unknown as THREE.WebGLRenderer, calls }
}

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
