import { describe, expect, it } from 'vitest'
import { blurCircleAtInfinityMm, blurCirclePx, largestBlurCirclePx, maxBlurDiameterPx } from './depthOfField'
import { blurCircleMm, minFocusM } from './lens'

const lens = { focalLength: 50, fNumber: 2.8, focusDistance: 3, sensorWidth: 36 }

describe('blur circle in pixels', () => {
  it('is blurCircleMm scaled by image width over sensor width: 50 mm f/2.8 at 3 m, a point at 6 m, 1000 px wide is 4.2037 px', () => {
    expect(blurCircleMm(50, 2.8, 3, 6)).toBeCloseTo(0.151332, 6)
    expect(blurCirclePx(lens, 6, 1000)).toBeCloseTo(4.2037, 4)
    expect(blurCirclePx(lens, 6, 1000)).toBeCloseTo((blurCircleMm(50, 2.8, 3, 6) / 36) * 1000, 12)
  })
  it('is negative in front of the focus, zero at it', () => {
    expect(blurCirclePx(lens, 1.5, 1000)).toBeCloseTo((-blurCircleMm(50, 2.8, 3, 1.5) / 36) * 1000, 12)
    expect(blurCirclePx(lens, 1.5, 1000)).toBeLessThan(0)
    expect(blurCirclePx(lens, 3, 1000)).toBe(0)
  })
  it('takes the sign against the clamped focus: focused closer than the lens allows, the minimum focus is the focus', () => {
    const close = { ...lens, focusDistance: 0.01 }
    expect(minFocusM(50)).toBeCloseTo(0.06, 12)
    expect(blurCirclePx(close, 0.05, 1000)).toBeLessThan(0)
    expect(blurCirclePx(close, 0.06, 1000)).toBe(0)
    expect(blurCirclePx(close, 0.07, 1000)).toBeGreaterThan(0)
  })
  it('at infinity, f^2 / (N (s - f)): 50 mm f/2.8 at 3 m is 0.302663 mm; 85 mm f/1.4 at 2 m is 2.69489 mm, 7.486% of 36 mm', () => {
    expect(blurCircleAtInfinityMm(50, 2.8, 3)).toBeCloseTo(0.302663, 6)
    expect(blurCircleAtInfinityMm(85, 1.4, 2)).toBeCloseTo(2.69489, 5)
    expect(blurCircleAtInfinityMm(85, 1.4, 2) / 36).toBeCloseTo(0.07486, 5)
    expect(blurCirclePx(lens, Infinity, 1000)).toBeCloseTo((0.302663 / 36) * 1000, 3)
    // The limit of the core formula.
    expect(blurCircleMm(50, 2.8, 3, 1e9)).toBeCloseTo(blurCircleAtInfinityMm(50, 2.8, 3), 6)
  })
})

describe('the largest blur circle and the clamp', () => {
  it('the clamp is a fraction of the image width, at least 8 px', () => {
    expect(maxBlurDiameterPx(1000, 0.02)).toBe(20)
    expect(maxBlurDiameterPx(100, 0.02)).toBe(8)
    expect(maxBlurDiameterPx(1000, 0.04)).toBe(40)
  })
  it('is the larger of the nearest content and infinity (the blur circle grows away from the focus on each side)', () => {
    const atNear = Math.abs(blurCirclePx(lens, 1, 1000))
    const atInf = blurCirclePx(lens, Infinity, 1000)
    expect(largestBlurCirclePx(lens, 1, 1000)).toBeCloseTo(Math.max(atNear, atInf), 12)
    expect(largestBlurCirclePx(lens, 2.9, 1000)).toBeCloseTo(atInf, 12)
    // Nothing nearer than the focus: infinity bounds it.
    expect(largestBlurCirclePx(lens, 5, 1000)).toBeCloseTo(atInf, 12)
  })
  it('a wide lens stopped down with nothing near is under a pixel', () => {
    const wide = { focalLength: 8, fNumber: 22, focusDistance: 1, sensorWidth: 36 }
    expect(largestBlurCirclePx(wide, 1, 2000)).toBeLessThan(1)
    expect(largestBlurCirclePx(wide, 0.05, 2000)).toBeGreaterThan(1)
  })
  it('is finite at the extremes: f/0.95 at 400 mm focused at 1000 m, content at the near plane', () => {
    const v = largestBlurCirclePx({ focalLength: 400, fNumber: 0.95, focusDistance: 1000, sensorWidth: 36 }, 0.05, 2000)
    expect(Number.isFinite(v)).toBe(true)
    expect(v).toBeGreaterThan(1000)
  })
})
