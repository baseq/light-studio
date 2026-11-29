import { describe, it, expect } from 'vitest'
import { heightFromDrag, SIDE_VIEW_PAD, sideViewLayout, sideViewSize } from './sideView'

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
    expect(heightFromDrag(2.4, 300, 250, 100, null)).toBeCloseTo(2.9, 12)
  })
  it('snaps to the step, and holds to 0 to 10 m', () => {
    expect(heightFromDrag(2.4, 300, 246, 100, 0.1)).toBeCloseTo(2.9, 12)
    expect(heightFromDrag(1, 0, 10_000, 10, null)).toBe(0)
    expect(heightFromDrag(1, 10_000, 0, 10, null)).toBe(10)
  })
})
