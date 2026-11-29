import { describe, it, expect } from 'vitest'
import { heightFromDrag, SIDE_VIEW_MIN_SEPARATION_PX, SIDE_VIEW_PAD, sideViewLayout, sideViewPlace, sideViewSize } from './sideView'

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
  it('raises by the travel up the screen at the scale', () => {
    expect(heightFromDrag(2.4, 300, 250, 100, null, 8)).toBeCloseTo(2.9, 12)
  })
  it('snaps to the step, and holds to 0 to the bounds height (M3 Task 5b: no longer 10 m)', () => {
    expect(heightFromDrag(2.4, 300, 246, 100, 0.1, 8)).toBeCloseTo(2.9, 12)
    expect(heightFromDrag(1, 0, 10_000, 10, null, 8)).toBe(0)
    expect(heightFromDrag(1, 10_000, 0, 10, null, 8)).toBe(8)
    expect(heightFromDrag(1, 10_000, 0, 10, null, 3)).toBe(3)
    expect(heightFromDrag(1, 10_000, 0, 10, null, 30)).toBe(30)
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
