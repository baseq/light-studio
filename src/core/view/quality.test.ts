import { describe, expect, it } from 'vitest'
import { MIB } from './cameraBudget'
import {
  BENCHMARK,
  FRAME_PER_GATHER_MPX,
  LOW_MEMORY_GB,
  TARGET_FRAME_MS,
  TOUCH_BUDGET_CAP,
  cameraBudgets,
  deviceClassOf,
  largestGateMpx,
  predictedFrameMs,
  type ScreenSize,
  QUALITY_TIERS,
  cappedShadowMapSize,
  decideTier,
  effectiveTier,
  parseQualityChoice,
  parseQualityTest,
  pixelRatioFor,
  type QualityTestResult,
} from './quality'

describe('the quality tier table', () => {
  it('pins what each tier decides: pixel ratio, shadow cap, depth of field, the camera-view budgets, how many bounce sources are kept and the soft shadows\' samples', () => {
    expect(QUALITY_TIERS).toEqual({
      high: { maxPixelRatio: 2, shadowMapCap: null, dof: { samples: 64, halfResolution: false, maxBlurFraction: 0.16 }, imageBudgetBytes: 192 * MIB, dofBudgetBytes: 128 * MIB, bounceSources: 12, frameShadowLights: 2, pcss: { blockerSamples: 16, filterSamples: 32, maxPenumbraTexels: 48 } },
      medium: { maxPixelRatio: 1.5, shadowMapCap: 2048, dof: { samples: 32, halfResolution: true, maxBlurFraction: 0.16 }, imageBudgetBytes: 128 * MIB, dofBudgetBytes: 64 * MIB, bounceSources: 8, frameShadowLights: 1, pcss: { blockerSamples: 12, filterSamples: 24, maxPenumbraTexels: 32 } },
      low: { maxPixelRatio: 1, shadowMapCap: 1024, dof: { samples: 16, halfResolution: true, maxBlurFraction: 0.12 }, imageBudgetBytes: 64 * MIB, dofBudgetBytes: 32 * MIB, bounceSources: 4, frameShadowLights: 1, pcss: { blockerSamples: 8, filterSamples: 16, maxPenumbraTexels: 20 } },
    })
  })

  it('PCSS samples fall from high to low', () => {
    for (const field of ['blockerSamples', 'filterSamples', 'maxPenumbraTexels'] as const) {
      expect(QUALITY_TIERS.high.pcss[field]).toBeGreaterThanOrEqual(QUALITY_TIERS.medium.pcss[field])
      expect(QUALITY_TIERS.medium.pcss[field]).toBeGreaterThanOrEqual(QUALITY_TIERS.low.pcss[field])
      expect(QUALITY_TIERS.low.pcss[field]).toBeGreaterThan(0)
    }
  })

  it('the pixel ratio is the device ratio held to the tier maximum (and never below 1)', () => {
    expect(pixelRatioFor('high', 3)).toBe(2)
    expect(pixelRatioFor('high', 2.25)).toBe(2)
    expect(pixelRatioFor('medium', 2)).toBe(1.5)
    expect(pixelRatioFor('medium', 2.25)).toBe(1.5)
    expect(pixelRatioFor('medium', 1)).toBe(1)
    expect(pixelRatioFor('low', 2)).toBe(1)
    expect(pixelRatioFor('high', 0.5)).toBe(1)
    expect(pixelRatioFor('high', Number.NaN)).toBe(1)
  })

  it('shadow maps: as chosen at High, at most 2048 at Medium and 1024 at Low', () => {
    for (const size of [512, 1024, 2048, 4096]) expect(cappedShadowMapSize('high', size)).toBe(size)
    expect([512, 1024, 2048, 4096].map((s) => cappedShadowMapSize('medium', s))).toEqual([512, 1024, 2048, 2048])
    expect([512, 1024, 2048, 4096].map((s) => cappedShadowMapSize('low', s))).toEqual([512, 1024, 1024, 1024])
  })
})

describe('budgets by device class', () => {
  it("a device with touch points and any coarse pointer is 'touch', whatever else is attached (ruling R8-5); otherwise 'pointer'", () => {
    // A bare tablet, and an iPad with a trackpad or keyboard-trackpad case (its primary pointer may then be fine): the same inputs.
    expect(deviceClassOf(5, true)).toBe('touch')
    expect(deviceClassOf(10, true)).toBe('touch') // a touch-screen laptop: the safe budget, accepted
    expect(deviceClassOf(1, true)).toBe('touch')
    expect(deviceClassOf(5, false)).toBe('pointer') // touch points reported but no coarse pointer (touch disabled, some desktops)
    expect(deviceClassOf(0, true)).toBe('pointer') // a coarse pointer without touch points (a stylus-like or emulated pointer)
    expect(deviceClassOf(0, false)).toBe('pointer') // a desktop with a mouse
    expect(deviceClassOf(Number.NaN, true)).toBe('pointer')
  })

  it('on a touch device image and depth of field never exceed 128 + 64 MiB at any tier; a pointer device keeps each tier\'s budgets', () => {
    expect(TOUCH_BUDGET_CAP).toEqual({ imageBudgetBytes: 128 * MIB, dofBudgetBytes: 64 * MIB })
    expect(cameraBudgets('high', 'touch')).toEqual({ imageBudgetBytes: 128 * MIB, dofBudgetBytes: 64 * MIB })
    expect(cameraBudgets('medium', 'touch')).toEqual({ imageBudgetBytes: 128 * MIB, dofBudgetBytes: 64 * MIB })
    expect(cameraBudgets('low', 'touch')).toEqual({ imageBudgetBytes: 64 * MIB, dofBudgetBytes: 32 * MIB })
    expect(cameraBudgets('high', 'pointer')).toEqual({ imageBudgetBytes: 192 * MIB, dofBudgetBytes: 128 * MIB })
    expect(cameraBudgets('medium', 'pointer')).toEqual({ imageBudgetBytes: 128 * MIB, dofBudgetBytes: 64 * MIB })
    expect(cameraBudgets('low', 'pointer')).toEqual({ imageBudgetBytes: 64 * MIB, dofBudgetBytes: 32 * MIB })
  })
})

describe('the start-up timing test decision', () => {
  // An 11-inch iPad (1194 x 834 CSS px at a ratio of 2), a 12.9-inch iPad (1366 x 1024 at 2), and a desktop monitor at a ratio of 1.
  const IPAD_11: ScreenSize = { width: 1194, height: 834, devicePixelRatio: 2 }
  const IPAD_13: ScreenSize = { width: 1366, height: 1024, devicePixelRatio: 2 }
  const DESKTOP: ScreenSize = { width: 1440, height: 900, devicePixelRatio: 1 }
  const steady = (ms: number, n = 20) => Array.from({ length: n }, () => ms)
  /** The largest per-gather time at which `tier`'s predicted frame on `screen` is within the target. */
  const limit = (tier: 'high' | 'medium', screen: ScreenSize) => TARGET_FRAME_MS / (FRAME_PER_GATHER_MPX[tier] * largestGateMpx(tier, screen))
  const decide = (samplesMs: number[], screen = IPAD_11, deviceMemoryGb?: number) => decideTier({ samplesMs, screen, deviceMemoryGb })

  it('the benchmark is version 2 (version 1 timed one load per frame)', () => {
    expect(BENCHMARK.version).toBe(2)
    expect(FRAME_PER_GATHER_MPX).toEqual({ high: 31, medium: 22, low: 31 })
    expect(TARGET_FRAME_MS).toBe(40)
  })

  it('the largest gate is the whole screen at the tier\'s pixel ratio; the predicted frame is per-gather time x factor x megapixels', () => {
    expect(largestGateMpx('high', IPAD_11)).toBeCloseTo((1194 * 834 * 4) / 1e6, 9)
    expect(largestGateMpx('medium', IPAD_11)).toBeCloseTo((1194 * 834 * 2.25) / 1e6, 9)
    expect(largestGateMpx('low', IPAD_11)).toBeCloseTo((1194 * 834) / 1e6, 9)
    expect(largestGateMpx('high', DESKTOP)).toBeCloseTo(1.296, 9)
    expect(predictedFrameMs('high', 0.5, IPAD_11)).toBeCloseTo(0.5 * 31 * 3.983184, 4)
    expect(predictedFrameMs('high', -0.1, IPAD_11)).toBe(0)
    expect(largestGateMpx('high', { width: Number.NaN, height: 800, devicePixelRatio: 2 })).toBe(0)
  })

  it('picks the highest tier whose predicted picture-changing frame is within the target', () => {
    // On the 11-inch iPad: High within about 0.32 ms a gather, Medium within about 0.81 ms.
    expect(limit('high', IPAD_11)).toBeCloseTo(0.324, 3)
    expect(limit('medium', IPAD_11)).toBeCloseTo(0.811, 3)
    expect(decide(steady(limit('high', IPAD_11)))).toMatchObject({ tier: 'high', reason: 'measured' })
    expect(decide(steady(limit('high', IPAD_11) + 0.001)).tier).toBe('medium')
    expect(decide(steady(limit('medium', IPAD_11))).tier).toBe('medium')
    expect(decide(steady(limit('medium', IPAD_11) + 0.001)).tier).toBe('low')
    // A few outliers do not move the median.
    expect(decide([...steady(0.1, 17), 50, 90, 120])).toMatchObject({ tier: 'high', medianMs: 0.1 })
  })

  it('the same device on a larger screen chooses a lower tier: its largest camera gate costs more', () => {
    const g = 0.3
    expect(decide(steady(g), DESKTOP).tier).toBe('high')
    expect(decide(steady(g), IPAD_11).tier).toBe('high')
    expect(decide(steady(g), IPAD_13).tier).toBe('medium')
    const h = 0.7
    expect(decide(steady(h), DESKTOP).tier).toBe('high')
    expect(decide(steady(h), IPAD_11).tier).toBe('medium')
    expect(decide(steady(h), IPAD_13).tier).toBe('low')
  })

  it('the median of an even count is the upper of the two middle values (the slower)', () => {
    expect(decide([0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8]).medianMs).toBe(0.5)
  })

  it('no samples (or none usable): Medium, with no median', () => {
    expect(decide([])).toEqual({ tier: 'medium', medianMs: null, samples: 0, reason: 'no-samples', memoryCapped: false })
    expect(decide([Number.NaN, Infinity, -Infinity, Number.NaN])).toMatchObject({ tier: 'medium', medianMs: null, samples: 0, reason: 'no-samples' })
  })

  it('NaN and infinite values are left out; negative ones (a difference of two timings scattering around a tiny cost) are kept', () => {
    expect(decide([...steady(0.1, 6), Number.NaN, Infinity])).toMatchObject({ tier: 'high', samples: 6 })
    expect(decide([-0.02, 0.01, 0.0, 0.03, -0.01, 0.02, 0.01])).toMatchObject({ tier: 'high', samples: 7, reason: 'measured' })
  })

  it('fewer samples than the minimum: one tier lower than they say (uncertain), never below Low', () => {
    expect(decide([0.1])).toMatchObject({ tier: 'medium', medianMs: 0.1, samples: 1, reason: 'few-samples' })
    expect(decide([limit('medium', IPAD_11) * 0.9]).tier).toBe('low')
    expect(decide([50]).tier).toBe('low')
    expect(decide(steady(0.1, BENCHMARK.minSamples)).reason).toBe('measured')
  })

  it('wildly bimodal timings decide from the slow mode (the upper quartile), not from the median', () => {
    const bimodal = [...steady(0.1, 11), ...steady(5, 9)]
    const d = decide(bimodal)
    expect(d.medianMs).toBe(0.1)
    expect(d).toMatchObject({ tier: 'low', reason: 'unstable' })
    // A spread within a factor of two is ordinary jitter.
    expect(decide([...steady(0.15, 10), ...steady(0.25, 10)])).toMatchObject({ tier: 'high', reason: 'measured' })
  })

  it(`a device that reports at most ${LOW_MEMORY_GB} GB of memory is never given High, whatever its timing`, () => {
    const fast = steady(0.05)
    expect(decide(fast, IPAD_11, 4)).toMatchObject({ tier: 'medium', memoryCapped: true })
    expect(decide(fast, IPAD_11, 2)).toMatchObject({ tier: 'medium', memoryCapped: true })
    expect(decide(fast, IPAD_11, 8)).toMatchObject({ tier: 'high', memoryCapped: false })
    expect(decide(fast, IPAD_11)).toMatchObject({ tier: 'high', memoryCapped: false })
    expect(decide(fast, IPAD_11, Number.NaN)).toMatchObject({ tier: 'high', memoryCapped: false })
    expect(decide(steady(5), IPAD_11, 2)).toMatchObject({ tier: 'low', memoryCapped: false })
  })
})

describe('the stored choice and test result', () => {
  const result: QualityTestResult = { version: BENCHMARK.version, tier: 'medium', medianMs: 12.4, date: '2026-11-13T10:00:00.000Z', reason: 'measured', memoryCapped: false }

  it('Automatic follows the test, or the fallback before there is one; a choice is a choice', () => {
    expect(effectiveTier('auto', result, 'high')).toBe('medium')
    expect(effectiveTier('auto', null, 'medium')).toBe('medium')
    expect(effectiveTier('auto', null, 'high')).toBe('high')
    expect(effectiveTier('low', result, 'high')).toBe('low')
  })

  it('parses a stored result of this benchmark version; anything else (an older version, garbage, nothing) is no result', () => {
    expect(parseQualityTest(JSON.stringify(result))).toEqual(result)
    expect(parseQualityTest(JSON.stringify({ ...result, medianMs: null, reason: 'no-samples' }))).toEqual({ ...result, medianMs: null, reason: 'no-samples' })
    expect(parseQualityTest(JSON.stringify({ ...result, version: BENCHMARK.version - 1 }))).toBeNull()
    expect(parseQualityTest(JSON.stringify({ ...result, tier: 'ultra' }))).toBeNull()
    expect(parseQualityTest(JSON.stringify({ ...result, medianMs: 'fast' }))).toBeNull()
    expect(parseQualityTest('{')).toBeNull()
    expect(parseQualityTest(null)).toBeNull()
  })

  it('parses a stored choice; anything else is Automatic', () => {
    expect(['auto', 'high', 'medium', 'low'].map(parseQualityChoice)).toEqual(['auto', 'high', 'medium', 'low'])
    expect(parseQualityChoice(null)).toBe('auto')
    expect(parseQualityChoice('ultra')).toBe('auto')
  })
})
