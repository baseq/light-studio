import { blurCirclePx } from '../../core/optics/depthOfField'
import { planDepthOfField } from './dof'

const lens = { focalLength: 50, fNumber: 2.8, focusDistance: 3, sensorWidth: 36 }
const base = { enabled: true, available: true, lens, nearestM: 1, imageWidthPx: 1000, maxFraction: 0.02 }

it('runs when on and some blur circle in view reaches a pixel, limited when one is larger than drawn', () => {
  const p = planDepthOfField(base)
  expect(p.run).toBe(true)
  expect(p.largestPx).toBeCloseTo(-blurCirclePx(lens, 1, 1000), 12) // the nearest content, in front of focus, dominates
  expect(p.maxDiameterPx).toBe(20)
  expect(p.limited).toBe(p.largestPx > 20)
  expect(planDepthOfField({ ...base, nearestM: 2.9 }).limited).toBe(false)
})

it('off, unavailable, or under a pixel: nothing runs and nothing is limited', () => {
  expect(planDepthOfField({ ...base, enabled: false })).toMatchObject({ run: false, reason: 'off', limited: false })
  expect(planDepthOfField({ ...base, available: false })).toMatchObject({ run: false, reason: 'unavailable', limited: false })
  const wide = { focalLength: 8, fNumber: 22, focusDistance: 1, sensorWidth: 36 }
  expect(planDepthOfField({ ...base, lens: wide, nearestM: 1, imageWidthPx: 2000 })).toMatchObject({ run: false, reason: 'under-a-pixel' })
})

it('nothing in view: the sky at infinity still bounds it', () => {
  const p = planDepthOfField({ ...base, nearestM: Infinity })
  expect(p.largestPx).toBeCloseTo(blurCirclePx(lens, Infinity, 1000), 12)
  expect(p.run).toBe(true)
})
