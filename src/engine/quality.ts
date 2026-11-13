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
  /**
   * The largest blur circle drawn, as a fraction of the image width (at least 8 px). Chosen by image quality: at this size a straight edge
   * blurred that much is smooth, straight and as wide as a uniform disc makes it, on gates from 670 to 4020 px wide, at every tier
   * (e2e/dof.spec.ts), and the spacing of the tier's samples over its radius, on the largest working image the memory budget allows, is
   * within the far gather's prefiltered levels (64 px blocks: quality.test.ts), so small bright sources make discs without blocks. Its cost
   * does not depend on it (the sample count does). 16% covers an 85 mm at f/1.4 focused at 2 m against infinity (7.5%), not a 135 mm at
   * f/1.4 focused at 2 m (19%). Larger circles are drawn at this size and the camera view says "Blur limited"
   * (docs/known-limitations.md).
   */
  maxBlurFraction: number
}

export const DOF_QUALITY: Readonly<Record<QualityTier, Readonly<DofQuality>>> = {
  high: { samples: 64, halfResolution: false, maxBlurFraction: 0.16 },
  medium: { samples: 32, halfResolution: true, maxBlurFraction: 0.16 },
  // 16 samples over 16% of the largest half-resolution working image would be 78 px apart: beyond the levels' 64 px.
  low: { samples: 16, halfResolution: true, maxBlurFraction: 0.12 },
}

export const DEFAULT_QUALITY: QualityTier = 'high'

export function dofQuality(tier: QualityTier): Readonly<DofQuality> {
  return DOF_QUALITY[tier]
}
