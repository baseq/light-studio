import { QUALITY_TIERS, type DofQuality, type QualityTier, type TierSettings } from '../core/view/quality'

export type { DofQuality, QualityTier, TierSettings }

/**
 * The engine's reads of the quality tier table (`QUALITY_TIERS` in src/core/view/quality.ts, the only place a tier-dependent constant
 * lives). The tier in use is the editor store's `qualityTier` (src/engine/qualitySettings.ts sets it from the user's choice or the timing
 * test). Before the settings are read it is `DEFAULT_QUALITY`.
 */
export const DEFAULT_QUALITY: QualityTier = 'high'

export function tierSettings(tier: QualityTier): Readonly<TierSettings> {
  return QUALITY_TIERS[tier]
}

export function dofQuality(tier: QualityTier): Readonly<DofQuality> {
  return QUALITY_TIERS[tier].dof
}
