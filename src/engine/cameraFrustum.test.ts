import { describe, expect, it } from 'vitest'
import { horizontalFovDeg, verticalFovDeg } from '../core/optics/lens'
import { frustumPoints, MAX_FRUSTUM_M } from './cameraFrustum'

describe('frustumPoints', () => {
  it('50 mm on full frame focused at 3 m: the corners at 3 m lie where the horizontal and vertical fields of view say', () => {
    const pts = frustumPoints(36, 24, 50, 3)
    expect(pts).toHaveLength(16) // four edges and four rectangle sides, two points each
    const corner = pts[1]!
    const hfov = (horizontalFovDeg(36, 50) * Math.PI) / 180
    const vfov = (verticalFovDeg(24, 50) * Math.PI) / 180
    expect(corner[2]).toBeCloseTo(-3, 12)
    expect(Math.abs(corner[0])).toBeCloseTo(3 * Math.tan(hfov / 2), 9)
    expect(Math.abs(corner[1])).toBeCloseTo(3 * Math.tan(vfov / 2), 9)
    // the angle between the +x and -x edges is the horizontal field of view
    const [a, b] = [pts[1]!, pts[3]!]
    expect(2 * Math.atan2(Math.abs(a[0]), -a[2]) * 180 / Math.PI).toBeCloseTo(horizontalFovDeg(36, 50), 9)
    expect(a[0]).toBeCloseTo(-b[0], 12)
  })
  it('every edge starts at the origin and the rectangle sits at the focus distance', () => {
    const pts = frustumPoints(36, 24, 35, 5)
    for (let i = 0; i < 8; i += 2) expect(pts[i]).toEqual([0, 0, 0])
    for (const p of pts.slice(8)) expect(p[2]).toBeCloseTo(-5, 12)
  })
  it('a focus distance beyond 30 m draws the edges to 30 m and no focus rectangle', () => {
    const pts = frustumPoints(36, 24, 50, 100)
    expect(pts).toHaveLength(8)
    for (let i = 1; i < 8; i += 2) expect(pts[i]![2]).toBeCloseTo(-MAX_FRUSTUM_M, 12)
    expect(frustumPoints(36, 24, 50, 30)).toHaveLength(16)
  })
  it('narrows with a longer lens and widens with a shorter one', () => {
    const half = (f: number) => frustumPoints(36, 24, f, 3)[1]![0]
    expect(Math.abs(half(135))).toBeLessThan(Math.abs(half(50)))
    expect(Math.abs(half(18))).toBeGreaterThan(Math.abs(half(50)))
  })
})
