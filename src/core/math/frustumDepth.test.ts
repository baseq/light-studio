import { describe, expect, it } from 'vitest'
import { createFrustumDepthScratch, nearestDepthInFrustum, type ViewFrustum } from './frustumDepth'

/** The 8 corners (index = x + 2y + 4z bits) of an axis-aligned box in view space, as a flat array. */
function box(min: [number, number, number], max: [number, number, number]): Float64Array {
  const c = new Float64Array(24)
  for (let i = 0; i < 8; i++) {
    c[i * 3] = i & 1 ? max[0] : min[0]
    c[i * 3 + 1] = i & 2 ? max[1] : min[1]
    c[i * 3 + 2] = i & 4 ? max[2] : min[2]
  }
  return c
}

/** 90 degrees across (tan = 1) both ways, near 0.05, far 500: the camera looks along -Z. */
const frustum: ViewFrustum = { tanX: 1, tanY: 1, near: 0.05, far: 500 }
const scratch = createFrustumDepthScratch()
const nearest = (corners: Float64Array, f = frustum) => nearestDepthInFrustum(corners, f, scratch)

describe('the nearest depth of a box inside the view', () => {
  it('a box straight ahead: its front face', () => {
    expect(nearest(box([-1, -1, -6], [1, 1, -4]))).toBeCloseTo(4, 12)
  })
  it('a box behind the camera, or wholly outside the sides, or beyond the far plane: not seen', () => {
    expect(nearest(box([-1, -1, 2], [1, 1, 4]))).toBe(Infinity)
    expect(nearest(box([10, -1, -6], [12, 1, -4]))).toBe(Infinity)
    expect(nearest(box([-1, -1, -700], [1, 1, -600]))).toBe(Infinity)
  })
  it('a box beside the view whose far part comes into it: where it enters the view', () => {
    // x from 3 to 4: inside where -z >= 3 (tan 1), so the nearest seen point is at depth 3.
    expect(nearest(box([3, -1, -10], [4, 1, -1]))).toBeCloseTo(3, 12)
  })
  it('a ground plane under a camera at 1.6 m: where the bottom of the view meets it', () => {
    const narrow: ViewFrustum = { tanX: 0.5, tanY: 0.25, near: 0.05, far: 500 }
    // A flat box (zero thickness) at y = -1.6, 1 km wide around the camera.
    expect(nearest(box([-500, -1.6, -500], [500, -1.6, 500]), narrow)).toBeCloseTo(1.6 / 0.25, 9)
  })
  it('the camera inside a box: the near plane', () => {
    expect(nearest(box([-10, -10, -10], [10, 10, 10]))).toBeCloseTo(0.05, 12)
  })
  it('a rotated box (corners in any orientation)', () => {
    // A unit cube turned 45 degrees about Y, centred 5 m ahead: its nearest edge is sqrt(0.5) in front of the centre.
    const c = new Float64Array(24)
    const h = 0.5
    for (let i = 0; i < 8; i++) {
      const x = i & 1 ? h : -h
      const y = i & 2 ? h : -h
      const z = i & 4 ? h : -h
      const a = Math.PI / 4
      c[i * 3] = x * Math.cos(a) + z * Math.sin(a)
      c[i * 3 + 1] = y
      c[i * 3 + 2] = -x * Math.sin(a) + z * Math.cos(a) - 5
    }
    expect(nearest(c)).toBeCloseTo(5 - Math.SQRT1_2, 9)
  })
})
