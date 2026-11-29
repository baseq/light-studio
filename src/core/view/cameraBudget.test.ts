import { describe, expect, it } from 'vitest'
import { cameraViewBudget, dofBytesPerWorkingPixel, MIB, sharedCameraBudgets } from './cameraBudget'
import { QUALITY_TIERS, TOUCH_BUDGET_CAP, cameraBudgets, type DeviceClass, type QualityTier } from './quality'

// Medium's budgets (128 MiB and 64 MiB, those of M2 before the tiers) unless a test names a tier.
const IMAGE_BUDGET_BYTES = QUALITY_TIERS.medium.imageBudgetBytes
const DOF_BUDGET_BYTES = QUALITY_TIERS.medium.dofBudgetBytes
const budgets = { imageBudgetBytes: IMAGE_BUDGET_BYTES, dofBudgetBytes: DOF_BUDGET_BYTES }

const budget = (width: number, height: number, depthOfField = true, halfResolution = false) =>
  cameraViewBudget({ gateWidth: width, gateHeight: height, depthOfField, dofHalfResolution: halfResolution, maxSamples: 4, ...budgets })

/** The budget at a tier, with its half resolution, as the engine asks for it. */
const atTier = (tier: QualityTier, width: number, height: number) =>
  cameraViewBudget({ gateWidth: width, gateHeight: height, depthOfField: true, dofHalfResolution: QUALITY_TIERS[tier].dof.halfResolution, maxSamples: 4, floatTargets: true, imageBudgetBytes: QUALITY_TIERS[tier].imageBudgetBytes, dofBudgetBytes: QUALITY_TIERS[tier].dofBudgetBytes })

/** The budget at a tier on a device class, as the engine asks for it. */
const onDevice = (tier: QualityTier, device: DeviceClass, width: number, height: number) =>
  cameraViewBudget({ gateWidth: width, gateHeight: height, depthOfField: true, dofHalfResolution: QUALITY_TIERS[tier].dof.halfResolution, maxSamples: 4, floatTargets: true, ...cameraBudgets(tier, device) })

describe('the camera view memory budget', () => {
  it('on a touch device High stays within 128 + 64 MiB: the 11-inch gate keeps 2 samples, the 12.9-inch none; Medium and Low at the gates their pixel ratio gives on a tablet of ratio 2', () => {
    const row = (tier: QualityTier, device: DeviceClass, gates: readonly (readonly [number, number])[]) =>
      gates.map(([w, h]) => {
        const b = onDevice(tier, device, w, h)
        expect(b.imageBytes + b.dofBytes).toBeLessThanOrEqual(192 * MIB)
        return [b.samples, b.scale, b.dofWidth, b.dofHeight]
      })
    const gates = [[1106, 737], [1640, 1093], [2360, 1573], [2732, 1821]] as const
    expect(row('high', 'touch', gates)).toEqual([[4, 1, 1106, 737], [4, 1, 1640, 1093], [2, 1, 1731, 1154], [0, 1, 1712, 1141]])
    expect(row('medium', 'touch', [[830, 553], [1230, 820], [1770, 1180], [2049, 1366]])).toEqual([[4, 1, 830, 553], [4, 1, 1230, 820], [4, 1, 1770, 1180], [2, 1, 2049, 1366]])
    expect(row('low', 'touch', [[553, 369], [820, 547], [1180, 787], [1366, 911]])).toEqual([[4, 1, 553, 369], [4, 1, 820, 547], [4, 1, 1180, 787], [2, 1, 1366, 911]])
  })

  it("Medium's budgets are 128 MiB for the image target and 64 MiB for depth of field", () => {
    expect(IMAGE_BUDGET_BYTES).toBe(128 * MIB)
    expect(DOF_BUDGET_BYTES).toBe(64 * MIB)
  })

  it('per tier, at the gates of an iPad class (1106, 1640, 2360 and 2732 px wide): MSAA, image scale and depth-of-field working size', () => {
    const gates = [[1106, 737], [1640, 1093], [2360, 1573], [2732, 1821]] as const
    const row = (tier: QualityTier) =>
      gates.map(([w, h]) => {
        const b = atTier(tier, w, h)
        return [b.samples, b.scale, b.dofWidth, b.dofHeight]
      })
    // High keeps 2 samples on the 12.9-inch gate and depth of field at full resolution up to the 11-inch gate.
    expect(row('high')).toEqual([[4, 1, 1106, 737], [4, 1, 1640, 1093], [2, 1, 2360, 1573], [2, 1, 2475, 1650]])
    expect(row('medium')).toEqual([[4, 1, 1106, 737], [4, 1, 1640, 1093], [2, 1, 2202, 1468], [0, 1, 2177, 1451]])
    expect(row('low')).toEqual([[4, 1, 1106, 737], [2, 1, 1559, 1039], [0, 1, 1505, 1003], [0, 1, 1468, 978]])
    for (const tier of ['high', 'medium', 'low'] as const) {
      for (const [w, h] of gates) {
        const b = atTier(tier, w, h)
        expect(b.imageBytes).toBeLessThanOrEqual(QUALITY_TIERS[tier].imageBudgetBytes)
        expect(b.dofBytes).toBeLessThanOrEqual(QUALITY_TIERS[tier].dofBudgetBytes)
      }
    }
  })

  it('a small gate keeps 4 MSAA samples at full scale, and depth of field at full resolution', () => {
    const b = budget(603, 402)
    expect(b).toMatchObject({ samples: 4, scale: 1, imageWidth: 603, imageHeight: 402, dofScale: 1, dofWidth: 603, dofHeight: 402 })
    // 4x MSAA colour (32 B) and depth (16 B), the resolved colour (8 B) and depth texture (4 B): 60 bytes a pixel.
    expect(b.imageBytes).toBe(603 * 402 * 60)
  })

  it('reduces MSAA before resolution: 2 samples at 2360 x 1573, none at 2732 x 1821, both at full scale', () => {
    expect(budget(2360, 1573)).toMatchObject({ samples: 2, scale: 1 })
    expect(budget(2732, 1821)).toMatchObject({ samples: 0, scale: 1 })
  })

  it('scales the image only when no MSAA is not enough, keeping the aspect within a pixel', () => {
    const b = budget(5000, 3333)
    expect(b.samples).toBe(0)
    expect(b.scale).toBeLessThan(1)
    expect(b.imageBytes).toBeLessThanOrEqual(IMAGE_BUDGET_BYTES)
    expect(Math.abs(b.imageWidth / b.imageHeight - 5000 / 3333) * b.imageHeight).toBeLessThanOrEqual(1)
  })

  it('every gate stays within both budgets; depth of field works at a capped size and needs nothing when off', () => {
    for (const [w, h] of [[603, 402], [1106, 737], [1640, 1093], [2360, 1573], [2732, 1821], [4096, 2731]] as const) {
      for (const half of [false, true]) {
        const b = budget(w, h, true, half)
        expect(b.imageBytes, `${w}x${h}`).toBeLessThanOrEqual(IMAGE_BUDGET_BYTES)
        expect(b.dofBytes, `${w}x${h}`).toBeLessThanOrEqual(DOF_BUDGET_BYTES)
        expect(b.dofScale).toBeLessThanOrEqual(1)
        expect(Math.abs(b.dofWidth / b.dofHeight - b.imageWidth / b.imageHeight) * b.dofHeight).toBeLessThanOrEqual(1)
      }
      expect(budget(w, h, false).dofBytes).toBe(0)
    }
    // The large iPad: the depth of field's working image is about 2 megapixels.
    const big = budget(2732, 1821)
    expect(big.dofWidth * big.dofHeight).toBeGreaterThan(1.8e6)
    expect(big.dofWidth * big.dofHeight).toBeLessThan(2.3e6)
    expect(big.dofScale).toBeCloseTo(0.65, 1)
  })

  it('counts the formats the engine allocates: two-byte scalars with float targets, four-channel half float without, and four-channel share levels', () => {
    // Colour 8, blur circles 2 (R16F) or 8 (RGBA16F), near and far 16 (4 at half resolution), levels (colour 8 + share 8) over a third.
    expect(dofBytesPerWorkingPixel(false, true)).toBeCloseTo(8 + 2 + 16 + 16 / 3 + 0.1, 6)
    expect(dofBytesPerWorkingPixel(false, false)).toBeCloseTo(8 + 8 + 16 + 16 / 3 + 0.1, 6)
    expect(dofBytesPerWorkingPixel(true, false)).toBeCloseTo(8 + 8 + 4 + 16 / 3 + 0.1, 6)
    const input = { gateWidth: 2732, gateHeight: 1821, depthOfField: true, dofHalfResolution: false, maxSamples: 4, ...budgets }
    const withFloats = cameraViewBudget({ ...input, floatTargets: true })
    const without = cameraViewBudget({ ...input, floatTargets: false })
    expect(without.dofBytes).toBeLessThanOrEqual(DOF_BUDGET_BYTES)
    expect(without.dofWidth * without.dofHeight).toBeLessThan(withFloats.dofWidth * withFloats.dofHeight)
  })

  it('without MSAA support it does not ask for samples', () => {
    expect(cameraViewBudget({ gateWidth: 603, gateHeight: 402, depthOfField: true, dofHalfResolution: false, maxSamples: 0, ...budgets }).samples).toBe(0)
  })
})

describe('the camera grid shares one budget (M3 Task 6, review I1)', () => {
  // The review's cases: a touch device at Medium (the touch cap: 128 MiB image, 64 MiB depth of field), half-resolution depth of field, 4x MSAA offered.
  const touch = cameraBudgets('high', 'touch')
  const total = (gates: { width: number; height: number }[]) => {
    const shared = sharedCameraBudgets(touch, gates.length)
    return gates.reduce((sum, g) => {
      const b = cameraViewBudget({ gateWidth: g.width, gateHeight: g.height, depthOfField: true, dofHalfResolution: true, maxSamples: 4, ...shared })
      return sum + b.imageBytes + b.dofBytes
    }, 0)
  }
  it('divides the image and depth-of-field budgets by the number of views shown', () => {
    expect(sharedCameraBudgets({ imageBudgetBytes: 120, dofBudgetBytes: 60 }, 4)).toEqual({ imageBudgetBytes: 30, dofBudgetBytes: 15 })
    expect(sharedCameraBudgets({ imageBudgetBytes: 120, dofBudgetBytes: 60 }, 1)).toEqual({ imageBudgetBytes: 120, dofBudgetBytes: 60 })
    expect(sharedCameraBudgets({ imageBudgetBytes: 120, dofBudgetBytes: 60 }, 0)).toEqual({ imageBudgetBytes: 120, dofBudgetBytes: 60 })
  })
  for (const [name, w, h] of [['iPad Pro 12.9', 2732, 2048], ['iPad 11', 2388, 1668]] as const) {
    it(`${name} (${w} x ${h}): 2, 3 or 4 tiles never use more than the single view's cap (192 MiB)`, () => {
      const single = total([{ width: w, height: Math.round(w / 1.5) }])
      const cap = TOUCH_BUDGET_CAP.imageBudgetBytes + TOUCH_BUDGET_CAP.dofBudgetBytes
      expect(single).toBeLessThanOrEqual(cap)
      for (const n of [2, 3, 4]) {
        // The cells of the grid over the whole buffer, a 3:2 gate in each.
        const cols = 2
        const rows = n > 2 ? 2 : 1
        const cell = { width: w / cols, height: h / rows }
        const gate = cell.width / cell.height > 1.5 ? { width: Math.round(cell.height * 1.5), height: Math.round(cell.height) } : { width: Math.round(cell.width), height: Math.round(cell.width / 1.5) }
        const bytes = total(Array.from({ length: n }, () => gate))
        expect(bytes, `${n} tiles: ${(bytes / MIB).toFixed(1)} MiB`).toBeLessThanOrEqual(cap)
      }
    })
  }
})
