import type { QualityTier } from '../store/editorStore'

export type { QualityTier }

/**
 * Rendering quality tiers. Task 8 chooses the tier for the device; until then the tier is fixed at `DEFAULT_QUALITY` (High). The editor
 * store's `qualityTier` holds it (set by tests through the browser hook, not by the user).
 */

export type DofQuality = {
  /** Samples per gather pass (a compile-time loop bound: one program per count, compiled on first use). */
  samples: number
  /** The gather passes run at half the image's resolution (in-focus pixels stay at full resolution). */
  halfResolution: boolean
}

export const DOF_QUALITY: Readonly<Record<QualityTier, Readonly<DofQuality>>> = {
  high: { samples: 64, halfResolution: false },
  medium: { samples: 32, halfResolution: true },
  low: { samples: 16, halfResolution: true },
}

export const DEFAULT_QUALITY: QualityTier = 'high'

export function dofQuality(tier: QualityTier): Readonly<DofQuality> {
  return DOF_QUALITY[tier]
}

/**
 * The largest blur circle drawn, as a fraction of the image width (at least 8 px): a gather of a fixed number of samples gets noisier as its
 * disc grows (its cost does not: measured the same at 2%, 4% and 8%). 8% covers an 85 mm at f/1.4 focused at 2 m against infinity (7.5%).
 * Larger circles are drawn at this size and the camera view says "Blur limited" (docs/known-limitations.md).
 */
export const MAX_BLUR_FRACTION = 0.08
