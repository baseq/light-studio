import { describe, it, expect } from 'vitest'
import { dragScaler } from '../math/fineDrag'
import { heightFromDrag, SIDE_VIEW_MIN_SEPARATION_PX, SIDE_VIEW_PAD, sideViewClearShift, sideViewLayout, sideViewPlace, sideViewSize } from './sideView'

describe('sideViewSize', () => {
  it('is 36% of the editor view wide, half as high (held to 150 to 220 px), and no wider than allowed', () => {
    expect(sideViewSize(1000, 2000)).toEqual({ width: 360, height: 180 })
    expect(sideViewSize(1366, 2000)).toEqual({ width: 1366 * 0.36, height: 220 })
    expect(sideViewSize(500, 2000)).toEqual({ width: 180, height: 150 })
    expect(sideViewSize(1000, 300).width).toBe(300)
  })
})

describe('sideViewLayout', () => {
  it('fits the object and its target with one scale, centred across, the floor at the bottom', () => {
    // 360 x 180: 244 px across, 128 px up. 2.9 m across -> 84.1 px/m; 2.4 m x 1.1 = 2.64 m up -> 48.5 px/m: height decides.
    const l = sideViewLayout(360, 180, 2.9, 2.4, 1.6)
    expect(l.scale).toBeCloseTo(128 / 2.64, 9)
    expect(l.floorY).toBe(180 - SIDE_VIEW_PAD.bottom)
    const targetX = l.objectX + 2.9 * l.scale
    expect(l.objectX - SIDE_VIEW_PAD.x).toBeCloseTo(360 - SIDE_VIEW_PAD.x - targetX, 9)
  })
  it('a far target: the distance decides the scale and the pair spans the width', () => {
    const l = sideViewLayout(360, 180, 20, 2, 1.6)
    expect(l.scale).toBeCloseTo(244 / 20, 9)
    expect(l.objectX).toBeCloseTo(SIDE_VIEW_PAD.x, 9)
  })
  it('stays finite for a target straight below and for zero heights', () => {
    const l = sideViewLayout(360, 180, 0, 0, 0)
    expect(Number.isFinite(l.scale) && Number.isFinite(l.objectX)).toBe(true)
  })
})

describe('heightFromDrag', () => {
  /** No Fine; Snap in `snapStep` steps when given. */
  const opts = (snapStep: number | null = null, fine = false) => ({ snapStep, scale: dragScaler(), fine })
  it('raises by the travel up the screen at the scale', () => {
    expect(heightFromDrag(2.4, 300, 250, 100, opts(), 8)).toBeCloseTo(2.9, 12)
  })
  it('snaps in steps from the start, not to a grid: 1.23 raised 0.37 m at 0.1 is 1.63; and holds to 0 to the bounds height (M3 Task 5b)', () => {
    expect(heightFromDrag(2.4, 300, 246, 100, opts(0.1), 8)).toBeCloseTo(2.9, 12)
    expect(heightFromDrag(1.23, 300, 263, 100, opts(0.1), 8)).toBe(1.63)
    expect(heightFromDrag(1.23, 300, 299, 100, opts(0.1), 8)).toBe(1.23)
    expect(heightFromDrag(1, 0, 10_000, 10, opts(), 8)).toBe(0)
    expect(heightFromDrag(1, 10_000, 0, 10, opts(), 8)).toBe(8)
    expect(heightFromDrag(1, 10_000, 0, 10, opts(), 3)).toBe(3)
    expect(heightFromDrag(1, 10_000, 0, 10, opts(), 30)).toBe(30)
  })
  it('with Fine follows a tenth of the travel, and turning Fine on mid-drag does not jump', () => {
    expect(heightFromDrag(2, 300, 200, 100, opts(null, true), 8)).toBeCloseTo(2.1, 12)
    const o = opts()
    expect(heightFromDrag(2, 300, 250, 100, o, 8)).toBeCloseTo(2.5, 12)
    o.fine = true
    expect(heightFromDrag(2, 300, 250, 100, o, 8)).toBeCloseTo(2.5, 12)
    expect(heightFromDrag(2, 300, 150, 100, o, 8)).toBeCloseTo(2.6, 12)
  })
})

describe('sideViewLayout: handles never overlap (review M-4)', () => {
  it('a target (nearly) straight below is drawn at least 44 px aside, the pair still centred; the heights keep their scale', () => {
    for (const distance of [0, 0.05, 0.3]) {
      const l = sideViewLayout(360, 180, distance, 2.4, 2)
      expect(l.targetX - l.objectX).toBeGreaterThanOrEqual(SIDE_VIEW_MIN_SEPARATION_PX)
      expect(SIDE_VIEW_MIN_SEPARATION_PX).toBeGreaterThanOrEqual(44)
      expect(l.objectX - SIDE_VIEW_PAD.x).toBeCloseTo(360 - SIDE_VIEW_PAD.x - l.targetX, 9)
      expect(l.scale).toBeCloseTo(128 / 2.64, 9)
    }
  })
  it('a target far enough aside is drawn at its true distance', () => {
    const l = sideViewLayout(360, 180, 2.9, 2.4, 1.6)
    expect(l.targetX - l.objectX).toBeCloseTo(2.9 * l.scale, 9)
  })
})

describe('sideViewPlace (review M-3)', () => {
  const area = { x: 0, y: 60, width: 800, height: 700 }
  const size = { width: 300, height: 150 }
  it('goes at the bottom right of the visible area, above the Add button', () => {
    const p = sideViewPlace(area, size, [])
    expect(p.left).toBe(800 - 16 - 300)
    expect(p.top).toBe(60 + 700 - 16 - 72 - 150)
  })
  it('moves to the bottom left when the selected symbol or its target would be under it (with a 22 px margin)', () => {
    const right = sideViewPlace(area, size, [])
    expect(sideViewPlace(area, size, [{ x: right.left + 10, y: right.top + 10 }]).left).toBe(16)
    expect(sideViewPlace(area, size, [{ x: right.left - 20, y: right.top + 50 }]).left).toBe(16)
    expect(sideViewPlace(area, size, [{ x: right.left - 30, y: right.top + 50 }]).left).toBe(right.left)
  })
  it('stays at the right when the left would cover them too', () => {
    const right = sideViewPlace(area, size, [])
    const p = sideViewPlace(area, size, [{ x: right.left + 10, y: right.top + 10 }, { x: 30, y: right.top + 10 }])
    expect(p.left).toBe(right.left)
  })
})

describe('sideViewClearShift (side-view-clear design)', () => {
  const area = { x: 0, y: 60, width: 800, height: 700 }
  const size = { width: 300, height: 150 }
  const right = sideViewPlace(area, size, []) // x 484..784, y 522..672; the left corner is x 16..316
  const at = (x: number, dy: number) => ({ x, y: right.top + dy })
  it('is 0 when the side view covers neither point', () => {
    expect(sideViewClearShift(area, size, { x: 400, y: 200 }, { x: 420, y: 300 })).toBe(0)
  })
  it('is 0 when the other corner is clear (the side view moves there instead)', () => {
    expect(sideViewClearShift(area, size, at(500, 10), at(600, 100))).toBe(0)
  })
  it('covered in both corners: up until the covered point is 22 px above the side view', () => {
    expect(sideViewClearShift(area, size, at(500, 40), at(30, 5))).toBe(40 + 22 + 1)
    expect(sideViewClearShift(area, size, at(30, 5), at(500, 90))).toBe(90 + 22 + 1)
  })
  it('after the pan, the side view stays in its corner and covers neither point', () => {
    const [symbol, target] = [at(500, 40), at(30, 5)]
    const s = sideViewClearShift(area, size, symbol, target)
    const moved = [symbol, target].map((p) => ({ x: p.x, y: p.y - s }))
    expect(sideViewPlace(area, size, moved)).toEqual(right)
    expect(sideViewClearShift(area, size, moved[0]!, moved[1]!)).toBe(0)
  })
  // A narrow plan: the corners overlap (x 184..484 and 16..316), so a point at x 250 is under the side view either way.
  const narrow = { x: 0, y: 60, width: 500, height: 700 }
  it('clears every covered point when that keeps both in view', () => {
    expect(sideViewClearShift(narrow, size, { x: 250, y: 150 }, at(250, 20))).toBe(20 + 22 + 1)
  })
  it('clears only the symbol when clearing its target would push the symbol out of the top', () => {
    expect(sideViewClearShift(narrow, size, { x: 250, y: 100 }, at(250, 100))).toBe(0)
    expect(sideViewClearShift(narrow, size, at(250, 10), { x: 250, y: 300 })).toBe(10 + 22 + 1)
  })
  it('is 0 when the symbol is outside the visible area', () => {
    expect(sideViewClearShift(area, size, { x: 900, y: right.top + 10 }, at(30, 10))).toBe(0)
  })
})
