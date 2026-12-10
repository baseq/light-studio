import { describe, expect, it } from 'vitest'
import { fitGate, gridCameras, gridCells, INSET_MARGIN_PX, INSET_WIDTH_FRACTION, layoutRects, showsCameraGrid, SIDE_BY_SIDE_MIN_WIDTH, toDevicePixels, viewRects, type Rect } from './viewRects'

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

describe('viewRects with the false-colour legend (it never covers the gate)', () => {
  const legend = { side: { width: 180, height: 200 }, strip: 60 }
  const overlaps = (a: Rect, b: Rect) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height
  const inside = (a: Rect, b: Rect) => a.x >= b.x && a.y >= b.y && a.x + a.width <= b.x + b.width && a.y + a.height <= b.y + b.height

  it('without a legend there is none, and the gate is as before', () => {
    const input = { layout: 'split' as const, cssWidth: 1340, cssHeight: 900, pixelRatio: 1, bufferWidth: 1340, bufferHeight: 900, sensorAspect: 1.5 }
    expect(viewRects(input).legend).toBeNull()
    expect(viewRects({ ...input, legend: null })).toEqual(viewRects(input))
  })

  it('under the gate when the bar below it has room: the gate does not move', () => {
    // Side by side at 1340 x 900: the camera half is 670 x 900, the 3:2 gate 670 x 447 with 226 px bars above and below.
    const input = { layout: 'split' as const, cssWidth: 1340, cssHeight: 900, pixelRatio: 1, bufferWidth: 1340, bufferHeight: 900, sensorAspect: 1.5 }
    const r = viewRects({ ...input, legend })
    expect(r.gate).toEqual(viewRects(input).gate)
    expect(r.legend!.placement).toBe('below')
    expect(r.legend!.rect).toEqual({ x: 670, y: r.gate!.y + r.gate!.height, width: 670, height: 60 })
  })

  it('beside the gate when only a side bar has room', () => {
    // Camera layout 1600 x 600: the gate 900 x 600, bars of 350 px either side.
    const r = viewRects({ layout: 'camera', cssWidth: 1600, cssHeight: 600, pixelRatio: 1, bufferWidth: 1600, bufferHeight: 600, sensorAspect: 1.5, legend })
    expect(r.gate).toEqual({ x: 350, y: 0, width: 900, height: 600 })
    expect(r.legend!.placement).toBe('side')
    expect(r.legend!.rect).toEqual({ x: 1250 + 85, y: 200, width: 180, height: 200 })
  })

  it('when no bar has room the gate shrinks to make room below it, and gate and legend are centred together', () => {
    // Camera layout 1340 x 893 holds a 3:2 gate exactly: no bars.
    const r = viewRects({ layout: 'camera', cssWidth: 1340, cssHeight: 893, pixelRatio: 1, bufferWidth: 1340, bufferHeight: 893, sensorAspect: 1.5, legend })
    expect(r.legend!.placement).toBe('below')
    expect(r.gate!.height).toBe(893 - 60)
    expect(r.gate!.width).toBe(Math.round(833 * 1.5))
    expect(r.legend!.rect).toEqual({ x: 0, y: r.gate!.y + r.gate!.height, width: 1340, height: 60 })
    expect(r.gate!.y).toBe(0)
  })

  it('in device pixels at a pixel ratio of 2 the legend is twice its CSS size', () => {
    const r = viewRects({ layout: 'split', cssWidth: 1340, cssHeight: 900, pixelRatio: 2, bufferWidth: 2680, bufferHeight: 1800, sensorAspect: 1.5, legend })
    expect(r.legend!.rect.height).toBe(120)
  })

  it('for many sizes, ratios, aspects and layouts: inside the camera rectangle, never over the gate, the gate keeps its aspect', () => {
    for (const ratio of [1, 1.5, 2, 2.625]) {
      for (const [w, h] of [[1340, 893], [1900, 1000], [820, 1100], [1180, 760], [1280, 720], [800, 1180], [1024, 600]] as const) {
        for (const layout of ['camera', 'split'] as const) {
          for (const aspect of [1.5, 16 / 9, 4 / 3, 2.39, 0.8]) {
            const bw = Math.round(w * ratio)
            const bh = Math.round(h * ratio)
            const r = viewRects({ layout, cssWidth: w, cssHeight: h, pixelRatio: ratio, bufferWidth: bw, bufferHeight: bh, sensorAspect: aspect, legend })
            const l = r.legend!.rect
            expect(inside(l, r.camera!)).toBe(true)
            expect(inside(r.gate!, r.camera!)).toBe(true)
            expect(overlaps(l, r.gate!)).toBe(false)
            expect(Math.abs(r.gate!.width / r.gate!.height - aspect)).toBeLessThan(2 / Math.min(r.gate!.width, r.gate!.height))
            // The editor view is not affected by the legend.
            expect(r.editor).toEqual(viewRects({ layout, cssWidth: w, cssHeight: h, pixelRatio: ratio, bufferWidth: bw, bufferHeight: bh, sensorAspect: aspect }).editor)
          }
        }
      }
    }
  })
})

describe('the inset layout (M3 Task 6): one view large, the other small at the bottom left', () => {
  it('1180 x 700: the camera view fills the area; the editor is 354 px wide (30%), of the large view’s aspect, 16 px in from the left and bottom', () => {
    expect(INSET_MARGIN_PX).toBe(16)
    expect(INSET_WIDTH_FRACTION).toBe(0.3)
    expect(layoutRects('inset', 1180, 700)).toEqual({
      camera: { x: 0, y: 0, width: 1180, height: 700 },
      editor: { x: 16, y: 700 - 16 - 210, width: 354, height: 210 },
      arrangement: 'inset',
      inset: 'editor',
    })
  })
  it('swapped: the editor fills the area and the camera view is the small one, in the same place', () => {
    expect(layoutRects('inset', 1180, 700, true)).toEqual({
      editor: { x: 0, y: 0, width: 1180, height: 700 },
      camera: { x: 16, y: 474, width: 354, height: 210 },
      arrangement: 'inset',
      inset: 'camera',
    })
    // The flag means nothing to the other layouts.
    expect(layoutRects('split', 1180, 700, true)).toEqual(layoutRects('split', 1180, 700))
  })
  it('a tiny area gives an inset inside it, never negative', () => {
    const r = layoutRects('inset', 10, 10)
    expect(r.editor!.x).toBeGreaterThanOrEqual(0)
    expect(r.editor!.y).toBeGreaterThanOrEqual(0)
    expect(r.editor!.width).toBeGreaterThanOrEqual(0)
  })
  it('in device pixels: the large view is the whole buffer, the small one rounds its edges (no gap or overlap at the margins) and lies inside', () => {
    for (const dpr of [1, 1.25, 1.5, 1.75, 2, 2.25, 2.625, 3]) {
      for (const [w, h] of [[1180, 700], [1194, 834], [834, 1194], [1138, 712], [1171.5, 913.3]] as const) {
        const bw = Math.floor(w * dpr)
        const bh = Math.floor(h * dpr)
        for (const swapped of [false, true]) {
          const r = viewRects({ layout: 'inset', swapped, cssWidth: w, cssHeight: h, pixelRatio: dpr, bufferWidth: bw, bufferHeight: bh, sensorAspect: 1.5 })
          const large = swapped ? r.editor! : r.camera!
          const small = swapped ? r.camera! : r.editor!
          expect(r.arrangement).toBe('inset')
          expect(r.inset).toBe(swapped ? 'camera' : 'editor')
          expect(large).toEqual({ x: 0, y: 0, width: bw, height: bh })
          const css = layoutRects('inset', w, h, swapped)
          const s = swapped ? css.camera! : css.editor!
          expect(small.x).toBe(Math.round(16 * dpr))
          expect(small.x + small.width).toBe(Math.round((s.x + s.width) * dpr))
          expect(small.y).toBe(Math.round(s.y * dpr))
          expect(small.y + small.height).toBe(Math.min(bh, Math.round((h - 16) * dpr)))
          expect(small.x + small.width).toBeLessThanOrEqual(bw)
          expect(small.y + small.height).toBeLessThanOrEqual(bh)
          // The gate is in the camera rectangle, wherever it is.
          expect(r.gate!.x).toBeGreaterThanOrEqual(r.camera!.x)
          expect(r.gate!.y + r.gate!.height).toBeLessThanOrEqual(r.camera!.y + r.camera!.height)
        }
      }
    }
  })
})

describe('the camera grid (owner C1-9): 2 cameras side by side, 3 or 4 in 2 x 2, each tile letterboxed to its camera', () => {
  it('shows only for the camera layout or the large camera view of the inset, with 2 to 4 cameras', () => {
    expect(showsCameraGrid('camera', false, 1)).toBe(false)
    expect(showsCameraGrid('camera', false, 2)).toBe(true)
    expect(showsCameraGrid('camera', true, 4)).toBe(true)
    expect(showsCameraGrid('camera', false, 5)).toBe(false)
    expect(showsCameraGrid('inset', false, 3)).toBe(true)
    // The small camera rectangle of the inset shows one camera, never a grid; split and editor neither.
    expect(showsCameraGrid('inset', true, 3)).toBe(false)
    expect(showsCameraGrid('split', false, 3)).toBe(false)
    expect(showsCameraGrid('editor', false, 3)).toBe(false)
  })
  it('cells: halves side by side for 2; a 2 x 2 grid for 3 (three cells) and 4, sharing edges exactly', () => {
    const area = { x: 0, y: 0, width: 1181, height: 701 }
    expect(gridCells(2, area)).toEqual([
      { x: 0, y: 0, width: 591, height: 701 },
      { x: 591, y: 0, width: 590, height: 701 },
    ])
    const four = gridCells(4, area)
    expect(four).toEqual([
      { x: 0, y: 0, width: 591, height: 351 },
      { x: 591, y: 0, width: 590, height: 351 },
      { x: 0, y: 351, width: 591, height: 350 },
      { x: 591, y: 351, width: 590, height: 350 },
    ])
    expect(gridCells(3, area)).toEqual(four.slice(0, 3))
  })
  it('viewRects: a tile per camera, each with its own gate of its camera’s aspect inside it; no single gate', () => {
    const r = viewRects({ layout: 'camera', cssWidth: 1180, cssHeight: 700, pixelRatio: 2, bufferWidth: 2360, bufferHeight: 1400, sensorAspect: 1.5, tileAspects: [1.5, 16 / 9, 2.39] })
    expect(r.gate).toBeNull()
    expect(r.tiles).toHaveLength(3)
    const cells = gridCells(3, r.camera!)
    r.tiles!.forEach((t, i) => {
      expect(t.rect).toEqual(cells[i])
      expect(t.gate).toEqual(fitGate(cells[i]!, [1.5, 16 / 9, 2.39][i]!))
    })
  })
  it('in the inset the grid is the large camera view, clear of the editor inset (here above it: 474 - 8 px), and the editor stays the small one', () => {
    const r = viewRects({ layout: 'inset', cssWidth: 1180, cssHeight: 700, pixelRatio: 1, bufferWidth: 1180, bufferHeight: 700, sensorAspect: 1.5, tileAspects: [1.5, 1.5] })
    expect(r.tiles!.map((t) => t.rect)).toEqual(gridCells(2, { x: 0, y: 0, width: 1180, height: 466 }))
    expect(r.editor).toEqual({ x: 16, y: 474, width: 354, height: 210 })
  })
  it('one tile aspect, or the small camera of a swapped inset, is no grid', () => {
    expect(viewRects({ layout: 'camera', cssWidth: 800, cssHeight: 600, pixelRatio: 1, bufferWidth: 800, bufferHeight: 600, sensorAspect: 1.5, tileAspects: [1.5] }).tiles).toBeUndefined()
    const swapped = viewRects({ layout: 'inset', swapped: true, cssWidth: 800, cssHeight: 600, pixelRatio: 1, bufferWidth: 800, bufferHeight: 600, sensorAspect: 1.5, tileAspects: [1.5, 1.5] })
    expect(swapped.tiles).toBeUndefined()
    expect(swapped.gate).not.toBeNull()
  })
  it('with the false-colour legend: one strip under the whole grid, the tiles above it', () => {
    const legend = { side: { width: 180, height: 200 }, strip: 60 }
    const r = viewRects({ layout: 'camera', cssWidth: 1180, cssHeight: 700, pixelRatio: 1, bufferWidth: 1180, bufferHeight: 700, sensorAspect: 1.5, tileAspects: [1.5, 1.5, 1.5, 1.5], legend })
    expect(r.legend).toEqual({ rect: { x: 0, y: 640, width: 1180, height: 60 }, placement: 'below' })
    expect(r.tiles!.map((t) => t.rect)).toEqual(gridCells(4, { x: 0, y: 0, width: 1180, height: 640 }))
  })
})

describe('the grid fits the visible scene area (M3 Task 6 fix round, R6-3): below the top bar, clear of an open drawer and of the editor inset', () => {
  const overlaps = (a: Rect, b: Rect) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height
  // The stage screen's geometry on the iPad Pro 11 (ratio 2): the top bar is 70 px (one row) in landscape and 132 px (two rows) in portrait; the
  // side drawer 380 px and 334 px wide (40% of the width, held to 320..380).
  const cases = [
    { name: 'landscape, drawer closed', w: 1194, h: 834, insets: { top: 70, right: 0, bottom: 0, left: 0 } },
    { name: 'landscape, drawer open', w: 1194, h: 834, insets: { top: 70, right: 380, bottom: 0, left: 0 } },
    { name: 'portrait, drawer closed', w: 834, h: 1194, insets: { top: 132, right: 0, bottom: 0, left: 0 } },
    { name: 'portrait, drawer open', w: 834, h: 1194, insets: { top: 132, right: 334, bottom: 0, left: 0 } },
  ]
  for (const c of cases) {
    for (const layout of ['camera', 'inset'] as const) {
      it(`${c.name}, ${layout} layout: every tile inside the visible area${layout === 'inset' ? ' and clear of the editor inset' : ''}`, () => {
        const ratio = 2
        const r = viewRects({ layout, cssWidth: c.w, cssHeight: c.h, pixelRatio: ratio, bufferWidth: c.w * ratio, bufferHeight: c.h * ratio, sensorAspect: 1.5, tileAspects: [1.5, 1.5, 16 / 9], gridInsets: c.insets })
        expect(r.tiles).toHaveLength(3)
        for (const t of r.tiles!) {
          expect(t.rect.y).toBeGreaterThanOrEqual(Math.round(c.insets.top * ratio))
          expect(t.rect.x + t.rect.width).toBeLessThanOrEqual(Math.round((c.w - c.insets.right) * ratio))
          expect(t.rect.y + t.rect.height).toBeLessThanOrEqual(c.h * ratio)
          if (layout === 'inset') expect(overlaps(t.rect, r.editor!)).toBe(false)
          expect(t.gate.width).toBeGreaterThan(100)
        }
      })
    }
  }
  it('pinned: landscape, drawer closed, inset layout: the grid takes the area right of the inset (more picture than above it), 8 px clear', () => {
    const r = viewRects({ layout: 'inset', cssWidth: 1194, cssHeight: 834, pixelRatio: 2, bufferWidth: 2388, bufferHeight: 1668, sensorAspect: 1.5, tileAspects: [1.5, 1.5, 1.5], gridInsets: { top: 70, right: 0, bottom: 0, left: 0 } })
    // The inset ends at 16 + 0.3 x 1194 = 374.2 CSS px; 8 px clear: 382.2, 764 device px. The bar: 140 device px.
    expect(r.tiles![0]!.rect.x).toBe(764)
    expect(r.tiles![0]!.rect.y).toBe(140)
    expect(r.tiles![1]!.rect.x + r.tiles![1]!.rect.width).toBe(2388)
    expect(r.tiles![2]!.rect.y + r.tiles![2]!.rect.height).toBe(1668)
  })
  it('pinned: portrait, drawer closed, inset layout: the grid takes the area above the inset when that holds more picture', () => {
    const r = viewRects({ layout: 'inset', cssWidth: 834, cssHeight: 1194, pixelRatio: 2, bufferWidth: 1668, bufferHeight: 2388, sensorAspect: 1.5, tileAspects: [1.5, 1.5, 1.5], gridInsets: { top: 132, right: 0, bottom: 0, left: 0 } })
    // The inset's top: 1194 - 16 - 358.2 = 819.8 CSS px; 8 px clear: 811.8, 1624 device px.
    expect(r.tiles![0]!.rect.x).toBe(0)
    expect(r.tiles![0]!.rect.y).toBe(264)
    expect(r.tiles![2]!.rect.y + r.tiles![2]!.rect.height).toBe(1624)
  })
  it('without insets the grid fills the camera rectangle as before', () => {
    const a = viewRects({ layout: 'camera', cssWidth: 1180, cssHeight: 700, pixelRatio: 1, bufferWidth: 1180, bufferHeight: 700, sensorAspect: 1.5, tileAspects: [1.5, 1.5] })
    const b = viewRects({ layout: 'camera', cssWidth: 1180, cssHeight: 700, pixelRatio: 1, bufferWidth: 1180, bufferHeight: 700, sensorAspect: 1.5, tileAspects: [1.5, 1.5], gridInsets: null })
    expect(b.tiles).toEqual(a.tiles)
    expect(a.tiles!.map((t) => t.rect)).toEqual(gridCells(2, { x: 0, y: 0, width: 1180, height: 700 }))
  })
})

describe('the cameras a grid shows (review M2)', () => {
  it('all of them, in order, from 2 to 4; none with 1, or with 5 or more (an older or imported scene): the single view instead', () => {
    expect(gridCameras(['a', 'b', 'c'], 'camera', false)).toEqual(['a', 'b', 'c'])
    expect(gridCameras(['a'], 'camera', false)).toBeNull()
    expect(gridCameras(['a', 'b', 'c', 'd', 'e'], 'camera', false)).toBeNull()
    expect(gridCameras(['a', 'b', 'c', 'd', 'e'], 'inset', false)).toBeNull()
    expect(gridCameras(['a', 'b'], 'inset', true)).toBeNull()
  })
})

// False colour legend clear of the screen's controls (UX review m6, docs/superpowers/specs/2026-12-09-legend-clear-design.md).
describe('with false colour on, one camera’s picture and legend fit the visible area, above the bottom controls', () => {
  const overlaps = (a: Rect, b: Rect) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height
  const inside = (a: Rect, b: Rect) => a.x >= b.x && a.y >= b.y && a.x + a.width <= b.x + b.width && a.y + a.height <= b.y + b.height
  const legend = { side: { width: 184, height: 300 }, strip: 64 }
  const ratio = 2
  const cases = [
    { name: 'landscape, drawer closed', w: 1194, h: 834, insets: { top: 70, right: 0, bottom: 0, left: 0, controls: 80 } },
    { name: 'landscape, drawer open', w: 1194, h: 834, insets: { top: 70, right: 380, bottom: 0, left: 0, controls: 80 } },
    { name: 'portrait, drawer closed', w: 834, h: 1194, insets: { top: 132, right: 0, bottom: 0, left: 0, controls: 80 } },
    { name: 'portrait, sheet open', w: 834, h: 1194, insets: { top: 132, right: 0, bottom: 400, left: 0, controls: 80 } },
  ]
  for (const c of cases) {
    for (const layout of ['camera', 'inset'] as const) {
      it(`${c.name}, ${layout} layout`, () => {
        const r = viewRects({ layout, cssWidth: c.w, cssHeight: c.h, pixelRatio: ratio, bufferWidth: c.w * ratio, bufferHeight: c.h * ratio, sensorAspect: 1.5, legend, gridInsets: c.insets })
        const visible = { x: 0, y: c.insets.top * ratio, width: (c.w - c.insets.right) * ratio, height: (c.h - c.insets.bottom - c.insets.controls - c.insets.top) * ratio }
        expect(inside(r.gate!, visible)).toBe(true)
        expect(inside(r.legend!.rect, visible)).toBe(true)
        expect(overlaps(r.gate!, r.legend!.rect)).toBe(false)
        if (layout === 'inset') {
          expect(overlaps(r.gate!, r.editor!)).toBe(false)
          expect(overlaps(r.legend!.rect, r.editor!)).toBe(false)
        }
        expect(r.gate!.width).toBeGreaterThan(200)
      })
    }
  }
  it('with false colour off, the picture keeps the whole camera rectangle', () => {
    const insets = { top: 70, right: 0, bottom: 0, left: 0, controls: 80 }
    const r = viewRects({ layout: 'camera', cssWidth: 1194, cssHeight: 834, pixelRatio: 2, bufferWidth: 2388, bufferHeight: 1668, sensorAspect: 1.5, legend: null, gridInsets: insets })
    expect(r.gate).toEqual(fitGate({ x: 0, y: 0, width: 2388, height: 1668 }, 1.5))
  })
  it('a legend already clear (a column beside the gate in a wide view) leaves the picture where it is', () => {
    const insets = { top: 70, right: 0, bottom: 0, left: 0, controls: 80 }
    const input = { layout: 'camera' as const, cssWidth: 2600, cssHeight: 1000, pixelRatio: 1, bufferWidth: 2600, bufferHeight: 1000, sensorAspect: 1.5, gridInsets: insets }
    const off = viewRects({ ...input, legend: null })
    const on = viewRects({ ...input, legend })
    expect(on.legend!.placement).toBe('side')
    expect(on.gate).toEqual(off.gate)
  })
  it('the strip width is known before the legend is shown: the same as once shown', () => {
    for (const layout of ['camera', 'inset'] as const) {
      const input = { layout, cssWidth: 1194, cssHeight: 834, pixelRatio: 2, bufferWidth: 2388, bufferHeight: 1668, sensorAspect: 1.5, gridInsets: { top: 70, right: 380, bottom: 0, left: 0, controls: 80 } }
      const off = viewRects({ ...input, legend: null, legendRoom: legend })
      const on = viewRects({ ...input, legend, legendRoom: legend })
      expect(on.legend!.placement).toBe('below')
      expect(off.stripWidth).toBe(on.legend!.rect.width)
      expect(on.stripWidth).toBe(on.legend!.rect.width)
      expect(off.legend).toBeNull()
    }
  })
  it('the camera as the small inset (views swapped) keeps its picture: the bottom controls are not over it (review I1)', () => {
    const input = { layout: 'inset' as const, swapped: true, cssWidth: 1194, cssHeight: 834, pixelRatio: 1, bufferWidth: 1194, bufferHeight: 834, sensorAspect: 1.5, legend }
    expect(viewRects({ ...input, gridInsets: { top: 70, right: 0, bottom: 0, left: 0, controls: 80 } })).toEqual(viewRects({ ...input, gridInsets: null }))
  })
  it('the camera grid’s strip is above the bottom controls too', () => {
    const insets = { top: 70, right: 0, bottom: 0, left: 0, controls: 80 }
    const r = viewRects({ layout: 'camera', cssWidth: 1194, cssHeight: 834, pixelRatio: 2, bufferWidth: 2388, bufferHeight: 1668, sensorAspect: 1.5, tileAspects: [1.5, 1.5], legend, gridInsets: insets })
    expect(r.legend!.rect.y + r.legend!.rect.height).toBeLessThanOrEqual((834 - 80) * 2)
  })
})

describe('a bottom sheet covering the canvas (portrait-sheet design, review fix): the views it would hide lie above it', () => {
  // iPad portrait, the sheet's top at 597 px.
  const W = 834
  const H = 1194
  const covered = H - 597
  it('stacked split: both views above the sheet, the camera on top', () => {
    expect(layoutRects('split', W, H, false, covered)).toEqual({
      editor: { x: 0, y: 298.5, width: W, height: 298.5 },
      camera: { x: 0, y: 0, width: W, height: 298.5 },
      arrangement: 'stacked',
    })
  })
  it('side-by-side split (a 12.9" iPad in portrait): both views above the sheet', () => {
    const r = layoutRects('split', 1024, 1366, false, 683)
    expect(r.editor).toEqual({ x: 0, y: 0, width: 512, height: 683 })
    expect(r.camera).toEqual({ x: 512, y: 0, width: 512, height: 683 })
  })
  it('the camera view alone: above the sheet', () => {
    expect(layoutRects('camera', W, H, false, covered).camera).toEqual({ x: 0, y: 0, width: W, height: 597 })
  })
  it('the editor view alone keeps the whole canvas (the 3D view pans instead)', () => {
    expect(layoutRects('editor', W, H, false, covered).editor).toEqual({ x: 0, y: 0, width: W, height: H })
  })
  it('inset, camera large: the camera view above the sheet, the editor inset at its bottom left', () => {
    const r = layoutRects('inset', W, H, false, covered)
    expect(r.camera).toEqual({ x: 0, y: 0, width: W, height: 597 })
    expect(r.editor).toEqual({ x: INSET_MARGIN_PX, y: 597 - INSET_MARGIN_PX - 597 * INSET_WIDTH_FRACTION, width: W * INSET_WIDTH_FRACTION, height: 597 * INSET_WIDTH_FRACTION })
  })
  it('inset, swapped: the editor keeps the whole canvas, the camera inset sits above the sheet', () => {
    const r = layoutRects('inset', W, H, true, covered)
    expect(r.editor).toEqual({ x: 0, y: 0, width: W, height: H })
    expect(r.camera!.y + r.camera!.height).toBe(597 - INSET_MARGIN_PX)
  })
  it('viewRects takes the covered part from the grid insets’ bottom', () => {
    const r = viewRects({ layout: 'split', cssWidth: W, cssHeight: H, pixelRatio: 1, bufferWidth: W, bufferHeight: H, sensorAspect: 1.5, gridInsets: { top: 132, right: 0, bottom: covered, left: 0, controls: 80 } })
    expect(r.editor!.y + r.editor!.height).toBe(597)
  })
})
