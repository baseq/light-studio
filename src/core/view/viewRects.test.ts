import { describe, expect, it } from 'vitest'
import { fitGate, layoutRects, SIDE_BY_SIDE_MIN_WIDTH, toDevicePixels, viewRects, type Rect } from './viewRects'

const area = (r: Rect) => r.width * r.height

describe('layoutRects (CSS pixels)', () => {
  it('editor layout: the editor view fills the area, no camera view', () => {
    expect(layoutRects('editor', 880, 700)).toEqual({ editor: { x: 0, y: 0, width: 880, height: 700 }, camera: null, arrangement: 'single' })
  })
  it('camera layout: the camera view fills the area, no editor view', () => {
    expect(layoutRects('camera', 880, 700)).toEqual({ editor: null, camera: { x: 0, y: 0, width: 880, height: 700 }, arrangement: 'single' })
  })
  it('split at 1024 px and wider: side by side, editor on the left, camera on the right, halves', () => {
    expect(SIDE_BY_SIDE_MIN_WIDTH).toBe(1024)
    expect(layoutRects('split', 1024, 600)).toEqual({
      editor: { x: 0, y: 0, width: 512, height: 600 },
      camera: { x: 512, y: 0, width: 512, height: 600 },
      arrangement: 'side-by-side',
    })
  })
  it('split below 1024 px: stacked, camera on top', () => {
    expect(layoutRects('split', 1023, 800)).toEqual({
      editor: { x: 0, y: 400, width: 1023, height: 400 },
      camera: { x: 0, y: 0, width: 1023, height: 400 },
      arrangement: 'stacked',
    })
  })
  it('an empty area gives empty rectangles, not negative ones', () => {
    const r = layoutRects('split', 0, 0)
    expect(r.editor).toEqual({ x: 0, y: 0, width: 0, height: 0 })
    expect(r.camera).toEqual({ x: 0, y: 0, width: 0, height: 0 })
  })
})

describe('toDevicePixels', () => {
  it('applies the pixel ratio once and rounds edges, not sizes', () => {
    expect(toDevicePixels({ x: 0, y: 0, width: 100.5, height: 50 }, 2, 1000, 1000)).toEqual({ x: 0, y: 0, width: 201, height: 100 })
    // Edges 10.25 and 20.5 round to 10 and 21: the width is 11, not round(10.25).
    expect(toDevicePixels({ x: 10.25, y: 0, width: 10.25, height: 1 }, 1, 1000, 1000)).toEqual({ x: 10, y: 0, width: 11, height: 1 })
  })
  it('clamps to the drawing buffer', () => {
    expect(toDevicePixels({ x: 0, y: 0, width: 501, height: 301 }, 2, 1001, 601)).toEqual({ x: 0, y: 0, width: 1001, height: 601 })
  })
  it('neighbouring rectangles neither overlap nor leave a gap, at fractional ratios and odd sizes', () => {
    for (const dpr of [1, 1.25, 1.5, 1.75, 2, 2.625, 3]) {
      for (const [w, h] of [[1023, 777], [1024, 600], [1171, 913], [879.5, 641.3], [1, 1]] as const) {
        const bw = Math.floor(w * dpr)
        const bh = Math.floor(h * dpr)
        for (const layout of ['split'] as const) {
          const css = layoutRects(layout, w, h)
          const e = toDevicePixels(css.editor!, dpr, bw, bh)
          const c = toDevicePixels(css.camera!, dpr, bw, bh)
          if (css.arrangement === 'side-by-side') {
            expect(e.x + e.width).toBe(c.x)
            expect(e.x).toBe(0)
            expect(c.x + c.width).toBe(bw)
            expect(e.height).toBe(bh)
          } else {
            expect(c.y + c.height).toBe(e.y)
            expect(c.y).toBe(0)
            expect(e.y + e.height).toBe(bh)
            expect(e.width).toBe(bw)
          }
          expect(area(e) + area(c)).toBe(bw * bh)
        }
      }
    }
  })
})

describe('fitGate', () => {
  it('contains the sensor aspect, centred: full frame 3:2 in a wide rectangle uses the full height', () => {
    expect(fitGate({ x: 0, y: 0, width: 1000, height: 400 }, 36 / 24)).toEqual({ x: 200, y: 0, width: 600, height: 400 })
  })
  it('in a tall rectangle it uses the full width, bars above and below', () => {
    expect(fitGate({ x: 10, y: 20, width: 600, height: 1000 }, 36 / 24)).toEqual({ x: 10, y: 320, width: 600, height: 400 })
  })
  it('stays inside its rectangle and is centred to within a pixel, for many sizes and aspects', () => {
    for (const aspect of [36 / 24, 24.89 / 18.66, 17.3 / 13, 2.39, 0.5, 1]) {
      for (const [w, h] of [[880, 371], [1191, 517], [577, 333], [3, 2], [1, 1]] as const) {
        const outer = { x: 7, y: 11, width: w, height: h }
        const g = fitGate(outer, aspect)
        for (const v of [g.x, g.y, g.width, g.height]) expect(Number.isInteger(v)).toBe(true)
        expect(g.x).toBeGreaterThanOrEqual(outer.x)
        expect(g.y).toBeGreaterThanOrEqual(outer.y)
        expect(g.x + g.width).toBeLessThanOrEqual(outer.x + outer.width)
        expect(g.y + g.height).toBeLessThanOrEqual(outer.y + outer.height)
        // One side fills its rectangle; the other has the aspect to within a pixel.
        expect(g.width === w || g.height === h).toBe(true)
        // (Tiny rectangles are left out: there the one-pixel minimum, not the aspect, decides.)
        if (w > 10 && h > 10) {
          if (w / h <= aspect) expect(Math.abs(g.height - w / aspect)).toBeLessThanOrEqual(0.5 + 1e-9)
          else expect(Math.abs(g.width - h * aspect)).toBeLessThanOrEqual(0.5 + 1e-9)
        }
        const left = g.x - outer.x
        const right = outer.x + outer.width - (g.x + g.width)
        const top = g.y - outer.y
        const bottom = outer.y + outer.height - (g.y + g.height)
        expect(Math.abs(left - right)).toBeLessThanOrEqual(1)
        expect(Math.abs(top - bottom)).toBeLessThanOrEqual(1)
      }
    }
  })
  it('is at least one pixel each way for a non-empty rectangle, and empty for an empty one', () => {
    expect(fitGate({ x: 0, y: 0, width: 100, height: 1 }, 0.01).width).toBe(1)
    expect(fitGate({ x: 0, y: 0, width: 0, height: 10 }, 1.5)).toEqual({ x: 0, y: 5, width: 0, height: 0 })
  })
})

describe('viewRects (CSS in, device pixels out)', () => {
  it('split, stacked, at pixel ratio 2, a full-frame camera: editor below, gate centred in the camera half', () => {
    const r = viewRects({ layout: 'split', cssWidth: 880, cssHeight: 700, pixelRatio: 2, bufferWidth: 1760, bufferHeight: 1400, sensorAspect: 1.5 })
    expect(r.editor).toEqual({ x: 0, y: 700, width: 1760, height: 700 })
    expect(r.camera).toEqual({ x: 0, y: 0, width: 1760, height: 700 })
    expect(r.gate).toEqual({ x: 355, y: 0, width: 1050, height: 700 })
  })
  it('no camera: the camera rectangle is there, the gate is not', () => {
    const r = viewRects({ layout: 'camera', cssWidth: 800, cssHeight: 600, pixelRatio: 1, bufferWidth: 800, bufferHeight: 600, sensorAspect: null })
    expect(r.editor).toBeNull()
    expect(r.camera).toEqual({ x: 0, y: 0, width: 800, height: 600 })
    expect(r.gate).toBeNull()
  })
  it('editor layout has neither camera rectangle nor gate', () => {
    const r = viewRects({ layout: 'editor', cssWidth: 800, cssHeight: 600, pixelRatio: 1.5, bufferWidth: 1200, bufferHeight: 900, sensorAspect: 1.5 })
    expect(r.editor).toEqual({ x: 0, y: 0, width: 1200, height: 900 })
    expect(r.camera).toBeNull()
    expect(r.gate).toBeNull()
  })
})
