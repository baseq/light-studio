import { cameraViewBudget } from '../core/view/cameraBudget'
import { QUALITY_TIERS } from '../core/view/quality'
import { EDITOR_DEFAULTS } from '../store/editorStore'
import { PREFILTER_LEVELS } from './effects/dofShaders'
import { DEFAULT_QUALITY, dofQuality } from './quality'

const DOF_QUALITY = { high: dofQuality('high'), medium: dofQuality('medium'), low: dofQuality('low') }

it('depth of field: High 64 samples at full resolution and blur up to 16%, Medium 32 at half and 16%, Low 16 at half and 12%; High by default', () => {
  expect(DOF_QUALITY).toEqual({
    high: { samples: 64, halfResolution: false, maxBlurFraction: 0.16 },
    medium: { samples: 32, halfResolution: true, maxBlurFraction: 0.16 },
    low: { samples: 16, halfResolution: true, maxBlurFraction: 0.12 },
  })
  expect(DEFAULT_QUALITY).toBe('high')
  expect(EDITOR_DEFAULTS.qualityTier).toBe(DEFAULT_QUALITY)
})

it('at every tier the prefiltered levels reach the spacing of its samples over its largest blur circle, on the largest working image', () => {
  for (const tier of ['high', 'medium', 'low'] as const) {
    const q = DOF_QUALITY[tier]
    const { imageBudgetBytes, dofBudgetBytes } = QUALITY_TIERS[tier]
    for (const [w, h] of [[1640, 1093], [2360, 1573], [2732, 1821], [4096, 2731]] as const) {
      const b = cameraViewBudget({ gateWidth: w, gateHeight: h, depthOfField: true, dofHalfResolution: q.halfResolution, maxSamples: 4, floatTargets: true, imageBudgetBytes, dofBudgetBytes })
      // The gather's reach (half the blur circle, plus half a pixel, in working pixels) and the spacing of its samples over it.
      const reach = (q.maxBlurFraction * b.dofWidth) / 2 + 0.5
      const spacing = reach * Math.sqrt(Math.PI / q.samples)
      expect(spacing, `${tier} at ${w} x ${h}`).toBeLessThanOrEqual(2 ** PREFILTER_LEVELS)
    }
  }
})

it('depth of field is on by default, not limited, and available until the camera view says otherwise', () => {
  expect(EDITOR_DEFAULTS.depthOfField).toBe(true)
  expect(EDITOR_DEFAULTS.blurLimited).toBe(false)
  expect(EDITOR_DEFAULTS.depthOfFieldUnavailable).toBe(false)
})
