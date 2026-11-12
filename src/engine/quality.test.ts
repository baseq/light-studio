import { EDITOR_DEFAULTS } from '../store/editorStore'
import { DEFAULT_QUALITY, DOF_QUALITY, MAX_BLUR_FRACTION } from './quality'

it('depth of field: High 64 samples at full resolution, Medium 32 and Low 16 at half; High by default', () => {
  expect(DOF_QUALITY).toEqual({ high: { samples: 64, halfResolution: false }, medium: { samples: 32, halfResolution: true }, low: { samples: 16, halfResolution: true } })
  expect(DEFAULT_QUALITY).toBe('high')
  expect(EDITOR_DEFAULTS.qualityTier).toBe(DEFAULT_QUALITY)
  expect(MAX_BLUR_FRACTION).toBeGreaterThanOrEqual(0.02)
})

it('depth of field is on by default, not limited, and available until the camera view says otherwise', () => {
  expect(EDITOR_DEFAULTS.depthOfField).toBe(true)
  expect(EDITOR_DEFAULTS.blurLimited).toBe(false)
  expect(EDITOR_DEFAULTS.depthOfFieldUnavailable).toBe(false)
})
