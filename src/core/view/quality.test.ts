import { describe, expect, it } from 'vitest'
import { MIB } from './cameraBudget'
import {
  BENCHMARK,
  BENCHMARK_THRESHOLDS,
  LOW_MEMORY_GB,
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
  it('pins what each tier decides: pixel ratio, shadow cap, depth of field and the camera-view budgets', () => {
    expect(QUALITY_TIERS).toEqual({
      high: { maxPixelRatio: 2, shadowMapCap: null, dof: { samples: 64, halfResolution: false, maxBlurFraction: 0.16 }, imageBudgetBytes: 192 * MIB, dofBudgetBytes: 128 * MIB },
      medium: { maxPixelRatio: 1.5, shadowMapCap: 2048, dof: { samples: 32, halfResolution: true, maxBlurFraction: 0.16 }, imageBudgetBytes: 128 * MIB, dofBudgetBytes: 64 * MIB },
      low: { maxPixelRatio: 1, shadowMapCap: 1024, dof: { samples: 16, halfResolution: true, maxBlurFraction: 0.12 }, imageBudgetBytes: 64 * MIB, dofBudgetBytes: 32 * MIB },
    })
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

describe('the start-up timing test decision', () => {
  const [high, medium] = BENCHMARK_THRESHOLDS
  const steady = (ms: number, n = 20) => Array.from({ length: n }, () => ms)

  it('thresholds are one ordered table: High, then Medium, Low beyond', () => {
    expect(BENCHMARK_THRESHOLDS.map((t) => t.tier)).toEqual(['high', 'medium'])
    expect(high!.maxMs).toBeLessThan(medium!.maxMs)
    expect(BENCHMARK.version).toBeGreaterThanOrEqual(1)
  })

  it('picks the tier from the median', () => {
    expect(decideTier({ samplesMs: steady(high!.maxMs * 0.5) })).toMatchObject({ tier: 'high', reason: 'measured' })
    expect(decideTier({ samplesMs: steady(high!.maxMs) }).tier).toBe('high')
    expect(decideTier({ samplesMs: steady(high!.maxMs + 0.01) }).tier).toBe('medium')
    expect(decideTier({ samplesMs: steady(medium!.maxMs) }).tier).toBe('medium')
    expect(decideTier({ samplesMs: steady(medium!.maxMs + 0.01) }).tier).toBe('low')
    // A few outliers (a garbage collection, a notification) do not move the median.
    const noisy = [...steady(high!.maxMs * 0.5, 17), 500, 900, 1200]
    expect(decideTier({ samplesMs: noisy })).toMatchObject({ tier: 'high', medianMs: high!.maxMs * 0.5 })
  })

  it('the median of an even count is the upper of the two middle values (the slower)', () => {
    expect(decideTier({ samplesMs: [1, 2, 3, 4, 5, 6, 7, 8] }).medianMs).toBe(5)
  })

  it('no samples (or none usable): Medium, with no median', () => {
    expect(decideTier({ samplesMs: [] })).toEqual({ tier: 'medium', medianMs: null, samples: 0, reason: 'no-samples', memoryCapped: false })
    expect(decideTier({ samplesMs: [Number.NaN, Infinity, -1, Number.NaN] })).toMatchObject({ tier: 'medium', medianMs: null, samples: 0, reason: 'no-samples' })
  })

  it('NaN, infinite and negative timings are left out', () => {
    expect(decideTier({ samplesMs: [...steady(high!.maxMs * 0.5, 6), Number.NaN, -3, Infinity] })).toMatchObject({ tier: 'high', samples: 6 })
  })

  it('fewer samples than the minimum: one tier lower than they say (uncertain), never below Low', () => {
    expect(decideTier({ samplesMs: [high!.maxMs * 0.5] })).toMatchObject({ tier: 'medium', medianMs: high!.maxMs * 0.5, samples: 1, reason: 'few-samples' })
    expect(decideTier({ samplesMs: [medium!.maxMs * 0.9] }).tier).toBe('low')
    expect(decideTier({ samplesMs: [medium!.maxMs * 5] }).tier).toBe('low')
    expect(decideTier({ samplesMs: steady(high!.maxMs * 0.5, BENCHMARK.minSamples) }).reason).toBe('measured')
  })

  it('wildly bimodal timings decide from the slow mode (the upper quartile), not from the median', () => {
    const fast = high!.maxMs * 0.3
    const slow = medium!.maxMs * 2
    const bimodal = [...steady(fast, 11), ...steady(slow, 9)]
    // The median alone says High.
    const d = decideTier({ samplesMs: bimodal })
    expect(d.medianMs).toBe(fast)
    expect(d).toMatchObject({ tier: 'low', reason: 'unstable' })
    // A spread within a factor of two is ordinary jitter.
    const jitter = [...steady(high!.maxMs * 0.5, 10), ...steady(high!.maxMs * 0.9, 10)]
    expect(decideTier({ samplesMs: jitter })).toMatchObject({ tier: 'high', reason: 'measured' })
  })

  it(`a device that reports at most ${LOW_MEMORY_GB} GB of memory is never given High, whatever its timing`, () => {
    const fast = steady(high!.maxMs * 0.2)
    expect(decideTier({ samplesMs: fast, deviceMemoryGb: 4 })).toMatchObject({ tier: 'medium', memoryCapped: true })
    expect(decideTier({ samplesMs: fast, deviceMemoryGb: 2 })).toMatchObject({ tier: 'medium', memoryCapped: true })
    expect(decideTier({ samplesMs: fast, deviceMemoryGb: 8 })).toMatchObject({ tier: 'high', memoryCapped: false })
    expect(decideTier({ samplesMs: fast })).toMatchObject({ tier: 'high', memoryCapped: false })
    expect(decideTier({ samplesMs: fast, deviceMemoryGb: Number.NaN })).toMatchObject({ tier: 'high', memoryCapped: false })
    // Below High it changes nothing.
    expect(decideTier({ samplesMs: steady(medium!.maxMs * 2), deviceMemoryGb: 2 })).toMatchObject({ tier: 'low', memoryCapped: false })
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
