/**
 * Rendering quality tiers: what each decides (this table is the only place a tier-dependent constant lives; the engine applies it), the
 * start-up timing test that chooses one for the device, and the user's choice. Pure.
 */

export type QualityTier = 'high' | 'medium' | 'low'

/** A mebibyte (as `MIB` in ./cameraBudget.ts; this module imports nothing, so the browser tests can import it). */
const MIB = 1024 * 1024

/** The user's choice: a tier, or Automatic (the timing test's tier). A device setting: not part of the scene, not undoable. */
export type QualityChoice = 'auto' | QualityTier

export const QUALITY_TIER_ORDER: readonly QualityTier[] = ['high', 'medium', 'low']

export type DofQuality = {
  /** Samples per gather pass (a compile-time loop bound: one program per count, compiled on first use). */
  samples: number
  /** The gather passes run at half the image's resolution (in-focus pixels stay at full resolution). */
  halfResolution: boolean
  /**
   * The largest blur circle drawn, as a fraction of the image width (at least 8 px). Chosen by image quality: at this size a straight edge
   * blurred that much is smooth, straight and as wide as a uniform disc makes it, on gates from 670 to 4020 px wide, at every tier
   * (e2e/dof.spec.ts), and the spacing of the tier's samples over its radius, on the largest working image the tier's memory budget allows,
   * is within the far gather's prefiltered levels (64 px blocks: src/engine/quality.test.ts), so small bright sources make discs without
   * blocks. Its cost does not depend on it (the sample count does). 16% covers an 85 mm at f/1.4 focused at 2 m against infinity (7.5%), not
   * a 135 mm at f/1.4 focused at 2 m (19%). Larger circles are drawn at this size and the camera view says "Blur limited"
   * (docs/known-limitations.md). Low: 16 samples over 16% of the largest half-resolution working image Medium's budget allowed would be 78 px
   * apart, beyond the levels' 64 px; 12% was chosen then and is kept.
   */
  maxBlurFraction: number
}

export type TierSettings = {
  /** The canvas's pixel ratio is the device's, held to this (and to at least 1). */
  maxPixelRatio: number
  /** Shadow maps at most this size (null: the size chosen on the light). A point light's half-size rule applies on top. */
  shadowMapCap: number | null
  dof: DofQuality
  /**
   * The camera view's memory budgets (src/core/view/cameraBudget.ts): its image target, and depth of field's working set. Medium keeps the
   * budgets sized for tablets in M2 (128 + 64 MiB). High is chosen only on a fast device that does not report 4 GB or less (a desktop GPU,
   * a recent iPad Pro): 192 + 128 MiB keep 2 MSAA samples on a full-screen 12.9-inch gate (2732 x 1821) and depth of field at full
   * resolution up to the 11-inch gate. Low (a slow device, where every large target costs time too) halves Medium's: 64 + 32 MiB, which
   * still keep 4 samples up to about 1.1 Mpx; at Low's pixel ratio of 1 the largest tablet gate is about 1.2 Mpx.
   */
  imageBudgetBytes: number
  dofBudgetBytes: number
}

export const QUALITY_TIERS: Readonly<Record<QualityTier, Readonly<TierSettings>>> = {
  high: { maxPixelRatio: 2, shadowMapCap: null, dof: { samples: 64, halfResolution: false, maxBlurFraction: 0.16 }, imageBudgetBytes: 192 * MIB, dofBudgetBytes: 128 * MIB },
  medium: { maxPixelRatio: 1.5, shadowMapCap: 2048, dof: { samples: 32, halfResolution: true, maxBlurFraction: 0.16 }, imageBudgetBytes: 128 * MIB, dofBudgetBytes: 64 * MIB },
  low: { maxPixelRatio: 1, shadowMapCap: 1024, dof: { samples: 16, halfResolution: true, maxBlurFraction: 0.12 }, imageBudgetBytes: 64 * MIB, dofBudgetBytes: 32 * MIB },
}

/** The canvas's pixel ratio at a tier on a device of `deviceRatio`: the device's, held to the tier's maximum and to at least 1. */
export function pixelRatioFor(tier: QualityTier, deviceRatio: number): number {
  const device = Number.isFinite(deviceRatio) ? deviceRatio : 1
  return Math.min(Math.max(1, device), QUALITY_TIERS[tier].maxPixelRatio)
}

/** A shadow map's size at a tier for the size chosen on the light (before a point light's half-size rule). */
export function cappedShadowMapSize(tier: QualityTier, selected: number): number {
  const cap = QUALITY_TIERS[tier].shadowMapCap
  return cap === null ? selected : Math.min(selected, cap)
}

// ---- The start-up timing test ----

/**
 * The timing test (src/engine/qualityBenchmark.ts). It draws a fixed scene of its own into targets of its own, `width` by `height`, whatever
 * the canvas: a full-screen "scene" pass with some shading arithmetic into a half-float image (alpha: a blur radius varying over the
 * frame), then a full-screen gather of `gatherSamples` taps over a disc of that radius (up to `maxRadiusPx`) from it, like depth of field's
 * far gather, the camera view's dominant cost (every cost measured so far is fill-rate bound: the gathers and full-screen passes). A
 * one-pixel read of the result after each frame makes the clock wait for the GPU. The first `warmUpFrames` (shader compilation) are not
 * counted; at most `maxFrames` are, within `budgetMs` of measured time; the whole test gives up after `capMs` (compilation included).
 * `version` changes whenever any of this does, so results measured by an older test are measured again.
 */
export const BENCHMARK = {
  version: 1,
  width: 1024,
  height: 576,
  gatherSamples: 32,
  maxRadiusPx: 48,
  warmUpFrames: 2,
  maxFrames: 30,
  budgetMs: 600,
  capMs: 4000,
  /** Fewer usable frames than this, and the result is uncertain: one tier lower than it says. */
  minSamples: 5,
  /** Beyond this ratio of the upper to the lower quartile the timings are unstable: the upper quartile decides. */
  unstableSpread: 2,
} as const

/**
 * The tier for a frame time of the timing test: the first whose `maxMs` the time is within; slower than the last, Low.
 *
 * A first estimate, to be checked on the owner's iPad and Android tablet (docs/manual-checks/m2-quality-notes.md). Measured on the software
 * renderer (Task 8 report), a camera-view frame in which the picture changes (a drag, a focus pull: depth of field recomputes every pass)
 * costs about 12.8 test frames at High in the 11-inch iPad's split view (a 1106 px gate), 2.3 at Medium (its gate at a pixel ratio of 1.5)
 * and 0.9 at Low; per megapixel of gate about 17, 5 and 4 test frames. So a test frame of 3 ms predicts such a frame at about 38 ms at High
 * in that split view (and Medium about 7 ms), and one of 15 ms about 35 ms at Medium (Low about 13 ms). Frames in which only the editor
 * view changes (orbiting) present the kept camera image and cost far less at every tier.
 */
export const BENCHMARK_THRESHOLDS: readonly { tier: QualityTier; maxMs: number }[] = [
  { tier: 'high', maxMs: 3 },
  { tier: 'medium', maxMs: 15 },
]

/** A device that reports this much memory or less (`navigator.deviceMemory`, GB) is never given High by Automatic. */
export const LOW_MEMORY_GB = 4

export type TierDecision = {
  tier: QualityTier
  /** The median of the usable frame times (ms), or null without any. */
  medianMs: number | null
  /** How many frame times were usable. */
  samples: number
  /**
   * measured: the median decided; unstable: the timings spread too far, the upper quartile decided; few-samples: too few frames, one
   * tier lower than they say; no-samples: nothing usable, Medium.
   */
  reason: 'measured' | 'unstable' | 'few-samples' | 'no-samples'
  /** High was measured but the device reports little memory: Medium. */
  memoryCapped: boolean
}

/** The value at fraction `q` of sorted values (the upper of two neighbours: the slower). */
function quantile(sorted: readonly number[], q: number): number {
  return sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))]!
}

function tierForMs(ms: number): QualityTier {
  for (const t of BENCHMARK_THRESHOLDS) if (ms <= t.maxMs) return t.tier
  return 'low'
}

const lower = (t: QualityTier): QualityTier => QUALITY_TIER_ORDER[Math.min(QUALITY_TIER_ORDER.length - 1, QUALITY_TIER_ORDER.indexOf(t) + 1)]!

/**
 * The tier for the timing test's frame times (ms). Unusable values (NaN, infinite, negative) are left out. When uncertain it chooses lower:
 * with no usable frame, Medium; with fewer than the minimum, one tier lower; with unstable timings, from the upper quartile. A device
 * reporting at most LOW_MEMORY_GB is not given High.
 */
export function decideTier(input: { samplesMs: readonly number[]; deviceMemoryGb?: number | undefined }): TierDecision {
  const usable = input.samplesMs.filter((v) => Number.isFinite(v) && v >= 0).sort((a, b) => a - b)
  if (usable.length === 0) return { tier: 'medium', medianMs: null, samples: 0, reason: 'no-samples', memoryCapped: false }
  const median = quantile(usable, 0.5)
  let reason: TierDecision['reason'] = 'measured'
  let ms = median
  const q1 = quantile(usable, 0.25)
  const q3 = quantile(usable, 0.75)
  if (usable.length >= 4 && q3 > BENCHMARK.unstableSpread * Math.max(q1, 1e-3)) {
    reason = 'unstable'
    ms = q3
  }
  let tier = tierForMs(ms)
  if (usable.length < BENCHMARK.minSamples) {
    reason = 'few-samples'
    tier = lower(tier)
  }
  const memory = input.deviceMemoryGb
  const memoryCapped = tier === 'high' && memory !== undefined && Number.isFinite(memory) && memory <= LOW_MEMORY_GB
  if (memoryCapped) tier = 'medium'
  return { tier, medianMs: median, samples: usable.length, reason, memoryCapped }
}

/** A stored timing-test result (`localStorage`, see src/engine/qualitySettings.ts). */
export type QualityTestResult = {
  version: number
  tier: QualityTier
  medianMs: number | null
  /** When it was measured (ISO 8601). */
  date: string
  /** The decision's reason, or 'interrupted' (the test was abandoned: Medium for the session, never stored). */
  reason: TierDecision['reason'] | 'interrupted'
  memoryCapped: boolean
}

const isTier = (v: unknown): v is QualityTier => v === 'high' || v === 'medium' || v === 'low'
const REASONS: readonly unknown[] = ['measured', 'unstable', 'few-samples', 'no-samples']

/** A stored result of this benchmark version, or null (nothing stored, unreadable, or measured by another version). */
export function parseQualityTest(raw: string | null): QualityTestResult | null {
  if (raw === null) return null
  let v: unknown
  try {
    v = JSON.parse(raw)
  } catch {
    return null
  }
  if (typeof v !== 'object' || v === null) return null
  const r = v as Record<string, unknown>
  if (r.version !== BENCHMARK.version || !isTier(r.tier) || typeof r.date !== 'string' || !REASONS.includes(r.reason) || typeof r.memoryCapped !== 'boolean') return null
  if (r.medianMs !== null && (typeof r.medianMs !== 'number' || !Number.isFinite(r.medianMs))) return null
  return { version: r.version, tier: r.tier, medianMs: r.medianMs as number | null, date: r.date, reason: r.reason as TierDecision['reason'], memoryCapped: r.memoryCapped }
}

/** A stored choice, or Automatic. */
export function parseQualityChoice(raw: string | null): QualityChoice {
  return raw === 'auto' || isTier(raw) ? raw : 'auto'
}

/** The tier in use: the chosen one, or for Automatic the test's (before there is one, `fallback`). */
export function effectiveTier(choice: QualityChoice, test: QualityTestResult | null, fallback: QualityTier): QualityTier {
  return choice !== 'auto' ? choice : (test?.tier ?? fallback)
}
