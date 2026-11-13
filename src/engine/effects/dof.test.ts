import { blurCirclePx } from '../../core/optics/depthOfField'
import { planDepthOfField, sameSettings, SETTINGS_FIELDS, writeSettings, type DofRun } from './dof'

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

describe('what a run depends on besides its image and depth', () => {
  const run: DofRun = {
    lens: { focalLength: 85, fNumber: 1.4, focusDistance: 2, sensorWidth: 36 },
    near: 0.05,
    far: 500,
    maxDiameterPx: 50,
    largestReachPx: 25,
    workingWidth: 600,
    workingHeight: 400,
    quality: { samples: 64, halfResolution: false, maxBlurFraction: 0.16 },
  }
  /** `run` with one setting changed. */
  const changed = (field: (typeof SETTINGS_FIELDS)[number]): DofRun => {
    switch (field) {
      case 'focalLength':
      case 'fNumber':
      case 'focusDistance':
      case 'sensorWidth':
        return { ...run, lens: { ...run.lens, [field]: run.lens[field] * 1.01 } }
      case 'samples':
        return { ...run, quality: { ...run.quality, samples: 32 } }
      case 'halfResolution':
        return { ...run, quality: { ...run.quality, halfResolution: true } }
      case 'maxBlurFraction':
        return { ...run, quality: { ...run.quality, maxBlurFraction: 0.12 } }
      default:
        return { ...run, [field]: run[field] + 1 }
    }
  }

  it('the same settings compare equal', () => {
    const kept = new Float64Array(SETTINGS_FIELDS.length)
    writeSettings(kept, run)
    expect(sameSettings(kept, { ...run, lens: { ...run.lens } })).toBe(true)
  })

  it('every setting of a run is compared (none dropped, largestReachPx among them)', () => {
    // Every leaf of a run: its own numbers, and its lens's and quality's.
    const leaves = Object.entries(run).flatMap(([k, v]) => (typeof v === 'object' ? Object.keys(v) : [k]))
    expect([...leaves].sort()).toEqual([...SETTINGS_FIELDS].sort())
  })

  // A pulled focus leaves the image and its depth exactly as they were: only this comparison makes depth of field run again.
  it.each(SETTINGS_FIELDS)('a change of %s is seen', (field) => {
    const kept = new Float64Array(SETTINGS_FIELDS.length)
    writeSettings(kept, run)
    expect(sameSettings(kept, changed(field))).toBe(false)
  })
})
