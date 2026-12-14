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
  /**
   * How many derived area lights the approximate bounce keeps (src/core/light/bounce.ts): the strongest by flux. Each is a RectAreaLight
   * every lit pixel shades, so it costs fill rate on every frame that draws the lit scene.
   */
  bounceSources: number
  /**
   * How many diffusion-frame sources (the strongest, kept first) also get a shadow-casting soft spot light at the frame (M3 Task 5c fix
   * round 1), so a subject behind a frame keeps a soft shadow. Each adds a shadow-map pass whenever shadows are redrawn.
   */
  frameShadowLights: number
  /**
   * The soft shadows of lights with a source size (soft boxes, diffusion frames: src/engine/pcss.ts). Per pixel of such a light's shadow:
   * a blocker search of `blockerSamples` shadow-map comparisons, repeated for each of its 4 refining steps when a blocker is found (so 5 ×
   * `blockerSamples` in and near a shadow, `blockerSamples` on open floor), then `filterSamples` comparisons over the penumbra. The
   * penumbra's radius is held to `maxPenumbraTexels` texels of the light's shadow map (what the filter's samples still cover smoothly):
   * larger penumbrae are drawn at that size (docs/known-limitations.md).
   */
  pcss: PcssQuality
}

export type PcssQuality = { blockerSamples: number; filterSamples: number; maxPenumbraTexels: number }

export const QUALITY_TIERS: Readonly<Record<QualityTier, Readonly<TierSettings>>> = {
  high: { maxPixelRatio: 2, shadowMapCap: null, dof: { samples: 64, halfResolution: false, maxBlurFraction: 0.16 }, imageBudgetBytes: 192 * MIB, dofBudgetBytes: 128 * MIB, bounceSources: 12, frameShadowLights: 2, pcss: { blockerSamples: 16, filterSamples: 32, maxPenumbraTexels: 48 } },
  medium: { maxPixelRatio: 1.5, shadowMapCap: 2048, dof: { samples: 32, halfResolution: true, maxBlurFraction: 0.16 }, imageBudgetBytes: 128 * MIB, dofBudgetBytes: 64 * MIB, bounceSources: 8, frameShadowLights: 1, pcss: { blockerSamples: 12, filterSamples: 24, maxPenumbraTexels: 32 } },
  low: { maxPixelRatio: 1, shadowMapCap: 1024, dof: { samples: 16, halfResolution: true, maxBlurFraction: 0.12 }, imageBudgetBytes: 64 * MIB, dofBudgetBytes: 32 * MIB, bounceSources: 4, frameShadowLights: 1, pcss: { blockerSamples: 8, filterSamples: 16, maxPenumbraTexels: 20 } },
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

// ---- Budgets by device class ----

/**
 * The device's class, for the camera view's memory: 'touch' whenever it has a touch screen, that is `navigator.maxTouchPoints > 0` and
 * `(any-pointer: coarse)` matches, whatever else is attached (ruling R8-5: an iPad with a trackpad or keyboard-trackpad case is still an
 * iPad's memory; a touch-screen laptop gets the safe budget too, which is accepted); else 'pointer' (a desktop or laptop).
 */
export type DeviceClass = 'touch' | 'pointer'

export function deviceClassOf(maxTouchPoints: number, anyCoarse: boolean): DeviceClass {
  return maxTouchPoints > 0 && anyCoarse ? 'touch' : 'pointer'
}

/**
 * On a touch device the camera view's image and depth of field never take more than this, at any tier: mobile browsers (Safari in
 * particular) reload a page whose tab uses too much memory, and `navigator.deviceMemory`, the only memory hint, is Chrome's alone and only
 * in a secure context, so it says nothing on an iPad or over the plain-HTTP LAN address. A desktop or laptop may use its tier's budgets.
 */
export const TOUCH_BUDGET_CAP = { imageBudgetBytes: 128 * MIB, dofBudgetBytes: 64 * MIB } as const

/** The camera view's memory budgets at a tier on a device class. */
export function cameraBudgets(tier: QualityTier, device: DeviceClass): { imageBudgetBytes: number; dofBudgetBytes: number } {
  const t = QUALITY_TIERS[tier]
  if (device === 'pointer') return { imageBudgetBytes: t.imageBudgetBytes, dofBudgetBytes: t.dofBudgetBytes }
  return { imageBudgetBytes: Math.min(t.imageBudgetBytes, TOUCH_BUDGET_CAP.imageBudgetBytes), dofBudgetBytes: Math.min(t.dofBudgetBytes, TOUCH_BUDGET_CAP.dofBudgetBytes) }
}

// ---- The start-up timing test ----

/**
 * The timing test (src/engine/qualityBenchmark.ts). It draws a fixed scene of its own into targets of its own, `width` by `height`, whatever
 * the canvas: a full-screen "scene" pass with some shading arithmetic into an image whose alpha is a blur radius varying over the frame (up
 * to `maxRadiusPx`), then full-screen gathers of `gatherSamples` taps over a disc of that radius, like depth of field's far gather, the
 * camera view's dominant cost (every cost measured so far is fill-rate bound: the gathers and full-screen passes). Each measured frame times
 * two loads, each followed by its own one-pixel read: one gather, and `gathers` chained gathers; the per-gather time is their difference
 * over `gathers - 1`, which cancels the read's synchronisation and the scene pass. `gathers` starts at `startGathers` and doubles (up to
 * `maxGathers`) until the difference is at least `minDifferenceMs`. The first `warmUpFrames` are not counted; at most `maxFrames` are,
 * within `budgetMs` of measured time (but at least `minSamples` if the `capMs` cap on the whole test allows). `version` changes whenever any
 * of this does, so results measured by an older test are measured again.
 */
export const BENCHMARK = {
  version: 2,
  width: 1024,
  height: 576,
  gatherSamples: 32,
  maxRadiusPx: 48,
  warmUpFrames: 2,
  startGathers: 4,
  maxGathers: 64,
  minDifferenceMs: 8,
  maxFrames: 30,
  budgetMs: 600,
  capMs: 4000,
  /** Fewer usable frames than this, and the result is uncertain: one tier lower than it says. */
  minSamples: 5,
  /** Beyond this ratio of the upper to the lower quartile the timings are unstable: the upper quartile decides. */
  unstableSpread: 2,
} as const

/** A picture-changing camera-view frame (a drag, a focus pull: depth of field recomputes every pass) should take at most this (ms). */
export const TARGET_FRAME_MS = 40

/**
 * How long a picture-changing camera-view frame takes per millisecond of the test's per-gather time and per megapixel of gate, at each tier
 * (ms per (ms × Mpx)). Measured (Task 8 report, fix round 1) as such a frame's time over the test's per-gather time times the gate's
 * megapixels, in the camera layout and split on the three device projects: on the GPU (a Radeon through ANGLE on Vulkan) High 17 to 23,
 * Medium 16 to 28, Low 18 to 53 (the GPU's frames carry a fixed 4 to 5 ms that does not scale with the gate, which inflates the small
 * gates' ratios); on the software renderer High 13 to 33 (growing with the gate), Medium about 9, Low about 8. Each tier takes the larger of
 * the two renderers' upper-middle values, so the prediction errs slow. A ratio, not an absolute: a tablet GPU may weigh the camera view's
 * passes against the test's gather differently (docs/manual-checks/m3-tablet.md, part J).
 */
export const FRAME_PER_GATHER_MPX: Readonly<Record<QualityTier, number>> = { high: 31, medium: 22, low: 31 }

/** The screen, for the largest camera gate it can show: CSS pixels and the device's pixel ratio. */
export type ScreenSize = { width: number; height: number; devicePixelRatio: number }

/** The largest camera gate this screen can show at a tier, in megapixels: the whole screen at the tier's pixel ratio. */
export function largestGateMpx(tier: QualityTier, screen: ScreenSize): number {
  const r = pixelRatioFor(tier, screen.devicePixelRatio)
  const w = Number.isFinite(screen.width) && screen.width > 0 ? screen.width : 0
  const h = Number.isFinite(screen.height) && screen.height > 0 ? screen.height : 0
  return (w * h * r * r) / 1e6
}

/** The predicted picture-changing frame at a tier (ms), from the test's per-gather time, on the largest gate of this screen. */
export function predictedFrameMs(tier: QualityTier, perGatherMs: number, screen: ScreenSize): number {
  return Math.max(0, perGatherMs) * FRAME_PER_GATHER_MPX[tier] * largestGateMpx(tier, screen)
}

/** A device that reports this much memory or less (`navigator.deviceMemory`, GB; Chrome only, and only over HTTPS) is never given High. */
export const LOW_MEMORY_GB = 4

export type TierDecision = {
  tier: QualityTier
  /** The median of the usable per-gather times (ms), or null without any. */
  medianMs: number | null
  /** How many per-gather times were usable. */
  samples: number
  /**
   * measured: the median decided; unstable: the timings spread too far, the upper quartile decided; few-samples: too few frames, one
   * tier lower than they say; no-samples: nothing usable, Medium. Only 'measured' results are stored.
   */
  reason: 'measured' | 'unstable' | 'few-samples' | 'no-samples'
  /** High was measured but the device reports little memory: Medium. */
  memoryCapped: boolean
}

/** The value at fraction `q` of sorted values (the upper of two neighbours: the slower). */
function quantile(sorted: readonly number[], q: number): number {
  return sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))]!
}

/** The highest tier whose predicted picture-changing frame on this screen is within TARGET_FRAME_MS; Low when none is. */
function tierFor(perGatherMs: number, screen: ScreenSize): QualityTier {
  for (const t of QUALITY_TIER_ORDER) if (predictedFrameMs(t, perGatherMs, screen) <= TARGET_FRAME_MS) return t
  return 'low'
}

const lower = (t: QualityTier): QualityTier => QUALITY_TIER_ORDER[Math.min(QUALITY_TIER_ORDER.length - 1, QUALITY_TIER_ORDER.indexOf(t) + 1)]!

/** The smallest lower quartile the spread test divides by (ms): per-gather differences of a fast device scatter around zero. */
const SPREAD_FLOOR_MS = 0.02

/**
 * The tier for the timing test's per-gather times (ms) on this screen: the highest whose predicted picture-changing frame, on the largest
 * gate the screen can show at that tier, is within TARGET_FRAME_MS. NaN and infinite values are left out (negative ones are kept: a
 * difference of two timings scatters around a tiny cost). When uncertain it chooses lower: with no usable value, Medium; with fewer than
 * the minimum, one tier lower; with unstable timings, from the upper quartile. A device reporting at most LOW_MEMORY_GB is not given High.
 */
export function decideTier(input: { samplesMs: readonly number[]; screen: ScreenSize; deviceMemoryGb?: number | undefined }): TierDecision {
  const usable = input.samplesMs.filter((v) => Number.isFinite(v)).sort((a, b) => a - b)
  if (usable.length === 0) return { tier: 'medium', medianMs: null, samples: 0, reason: 'no-samples', memoryCapped: false }
  const median = quantile(usable, 0.5)
  let reason: TierDecision['reason'] = 'measured'
  let ms = median
  const q1 = quantile(usable, 0.25)
  const q3 = quantile(usable, 0.75)
  if (usable.length >= 4 && q3 > BENCHMARK.unstableSpread * Math.max(q1, SPREAD_FLOOR_MS)) {
    reason = 'unstable'
    ms = q3
  }
  let tier = tierFor(ms, input.screen)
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
