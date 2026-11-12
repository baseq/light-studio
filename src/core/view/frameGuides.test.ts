import { describe, expect, it } from 'vitest'
import { ACTION_SAFE, TITLE_SAFE, deliveryFrame } from '../optics/frame'
import type { FrameGuide } from '../schema/types'
import { frameGuideRects, guideLineWidth } from './frameGuides'
import type { Rect } from './viewRects'

const GUIDES: FrameGuide[] = ['gate', '16:9', '1.85:1', '2.39:1', '4:3']
const edges = (r: Rect) => [r.x, r.y, r.x + r.width, r.y + r.height]

describe('frameGuideRects (device pixels)', () => {
  it('the delivery frame is deliveryFrame of the gate, each edge rounded to a whole pixel (within half a pixel of exact)', () => {
    for (const gate of [{ x: 0, y: 0, width: 1340, height: 893 }, { x: 37, y: 211, width: 671, height: 447 }, { x: 5, y: 0, width: 1001, height: 563 }]) {
      for (const [w, h] of [[36, 24], [24.89, 18.66], [32, 18], [17.3, 13]] as const) {
        for (const g of GUIDES) {
          const f = deliveryFrame(w, h, g)
          const exact = [gate.x + f.x * gate.width, gate.y + f.y * gate.height, gate.x + (f.x + f.width) * gate.width, gate.y + (f.y + f.height) * gate.height]
          const r = frameGuideRects(gate, w, h, g)
          edges(r.delivery).forEach((e, i) => {
            expect(Number.isInteger(e)).toBe(true)
            expect(Math.abs(e - exact[i]!)).toBeLessThanOrEqual(0.5)
          })
        }
      }
    }
  })

  it('2.39:1 on full frame in a 1200 x 800 gate: a letterbox 1200 x 502 at y 149', () => {
    const r = frameGuideRects({ x: 0, y: 0, width: 1200, height: 800 }, 36, 24, '2.39:1')
    // Height 800 * 1.5 / 2.39 = 502.09; top (800 - 502.09) / 2 = 148.95.
    expect(r.delivery).toEqual({ x: 0, y: 149, width: 1200, height: 502 })
  })

  it('4:3 on a 16:9 sensor: a pillarbox, full height, centred', () => {
    const r = frameGuideRects({ x: 100, y: 50, width: 1600, height: 900 }, 32, 18, '4:3')
    // Width 1600 * (4 / 3) / (16 / 9) = 1200, so 200 px either side.
    expect(r.delivery).toEqual({ x: 300, y: 50, width: 1200, height: 900 })
  })

  it('action safe and title safe are ACTION_SAFE and TITLE_SAFE of the delivery frame, centred in it', () => {
    const gate = { x: 10, y: 20, width: 1600, height: 900 }
    const r = frameGuideRects(gate, 32, 18, '16:9')
    expect(r.delivery).toEqual(gate)
    for (const [rect, k] of [[r.action, ACTION_SAFE], [r.title, TITLE_SAFE]] as const) {
      expect(Math.abs(rect.width - 1600 * k)).toBeLessThanOrEqual(1)
      expect(Math.abs(rect.height - 900 * k)).toBeLessThanOrEqual(1)
      expect(Math.abs(rect.x + rect.width / 2 - (10 + 800))).toBeLessThanOrEqual(0.5)
      expect(Math.abs(rect.y + rect.height / 2 - (20 + 450))).toBeLessThanOrEqual(0.5)
    }
    expect(r.title.width).toBeLessThan(r.action.width)
  })

  it('the centre is the delivery frame centre (the gate centre: the frame is centred)', () => {
    const r = frameGuideRects({ x: 0, y: 0, width: 1201, height: 801 }, 36, 24, '2.39:1')
    expect(r.centre).toEqual({ x: 600.5, y: 400.5 })
  })
})

describe('guideLineWidth', () => {
  it('whole device pixels: 1 CSS px at whole ratios, the nearest whole number of device pixels at fractional ones', () => {
    expect(guideLineWidth(1)).toBe(1)
    expect(guideLineWidth(2)).toBe(2)
    expect(guideLineWidth(3)).toBe(3)
    expect(guideLineWidth(1.25)).toBe(1)
    expect(guideLineWidth(1.5)).toBe(2)
    expect(guideLineWidth(2.625)).toBe(3)
    expect(guideLineWidth(0.5)).toBe(1)
  })
})
