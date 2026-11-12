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
 * The largest blur circle drawn, as a fraction of the image width (at least 8 px). Chosen by image quality: at 16% a straight edge blurred
 * that much is smooth, straight and as wide as a uniform disc makes it, on gates from 670 to 2640 px wide (e2e/dof.spec.ts), and small
 * bright sources make round discs without blocks or speckle; the far gather's prefiltered levels reach 32 px blocks, the spacing of 64
 * samples over a radius of 16% of the largest working image the memory budget allows. Its cost does not depend on it (the sample count
 * does). It covers an 85 mm at f/1.4 focused at 2 m against infinity (7.5%), not a 135 mm at f/1.4 focused at 2 m (19%). Larger circles are
 * drawn at this size and the camera view says "Blur limited" (docs/known-limitations.md).
 */
export const MAX_BLUR_FRACTION = 0.16
