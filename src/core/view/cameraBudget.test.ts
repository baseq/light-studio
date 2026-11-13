import { describe, expect, it } from 'vitest'
import { cameraViewBudget, DOF_BUDGET_BYTES, dofBytesPerWorkingPixel, IMAGE_BUDGET_BYTES, MIB } from './cameraBudget'

const budget = (width: number, height: number, depthOfField = true, halfResolution = false) =>
  cameraViewBudget({ gateWidth: width, gateHeight: height, depthOfField, dofHalfResolution: halfResolution, maxSamples: 4 })

describe('the camera view memory budget', () => {
  it('budgets are 128 MiB for the image target and 64 MiB for depth of field', () => {
    expect(IMAGE_BUDGET_BYTES).toBe(128 * MIB)
    expect(DOF_BUDGET_BYTES).toBe(64 * MIB)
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
    const input = { gateWidth: 2732, gateHeight: 1821, depthOfField: true, dofHalfResolution: false, maxSamples: 4 }
    const withFloats = cameraViewBudget({ ...input, floatTargets: true })
    const without = cameraViewBudget({ ...input, floatTargets: false })
    expect(without.dofBytes).toBeLessThanOrEqual(DOF_BUDGET_BYTES)
    expect(without.dofWidth * without.dofHeight).toBeLessThan(withFloats.dofWidth * withFloats.dofHeight)
  })

  it('without MSAA support it does not ask for samples', () => {
    expect(cameraViewBudget({ gateWidth: 603, gateHeight: 402, depthOfField: true, dofHalfResolution: false, maxSamples: 0 }).samples).toBe(0)
  })
})
