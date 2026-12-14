import { describe, expect, it } from 'vitest'
import {
  apparentSizeDeg,
  BEAM_END_SHARE,
  GRID_DEGS,
  resizeSoftbox,
  SOFTBOX_DEFAULTS,
  SOFTBOX_SHAPES,
  softboxDefaultsFor,
  softboxBeamHalfRad,
  softboxFace,
  softboxGridCutoffRad,
  softboxGridShare,
  softboxOnAxisNits,
  softboxOutputFactor,
  softboxProfile,
  softboxProfileFor,
  softboxUniformity,
  SoftboxSchema,
  type Softbox,
} from './softbox'
import { defaultModifier, MODIFIER_KINDS, MODIFIER_LABELS, ModifierSchema } from './index'

const area = (f: { widthM: number; heightM: number }) => f.widthM * f.heightM
const bare: Softbox = { ...SOFTBOX_DEFAULTS, frontDiffusion: false, innerDiffusion: false }

/** ∫ profile(θ)·sinθ·2π dθ over the front hemisphere, midpoint rule. */
function hemisphereIntegral(box: Softbox, steps = 2000): number {
  let sum = 0
  const dTheta = Math.PI / 2 / steps
  for (let i = 0; i < steps; i++) {
    const theta = (i + 0.5) * dTheta
    sum += softboxProfile(Math.cos(theta), box) * Math.sin(theta) * 2 * Math.PI * dTheta
  }
  return sum
}

describe('the beam ends (one source for the profile, the bounce pass and the shadow proxy)', () => {
  it("the grid's outer cut-off is half its rated angle plus half its soft edge, held to the rated range", () => {
    expect(softboxGridCutoffRad({ ...SOFTBOX_DEFAULTS, grid: true, gridDeg: 40 })).toBeCloseTo((24 * Math.PI) / 180, 12)
    expect(softboxGridCutoffRad({ ...SOFTBOX_DEFAULTS, grid: true, gridDeg: 90 as never })).toBeCloseTo((29 * Math.PI) / 180, 12)
    // The profile is the spill alone beyond it.
    const box = { ...SOFTBOX_DEFAULTS, grid: true, gridDeg: 30 as const, spillControl: 1 }
    expect(softboxProfile(Math.cos(softboxGridCutoffRad(box) + 1e-6), box)).toBe(0)
  })
  it('a diffused box shines over the half space; a grid ends at its cut-off; a bare parabolic where it is down to 1%', () => {
    expect(softboxBeamHalfRad(SOFTBOX_DEFAULTS)).toBe(Math.PI / 2)
    const gridded = { ...SOFTBOX_DEFAULTS, grid: true, gridDeg: 20 as const }
    expect(softboxBeamHalfRad(gridded)).toBe(softboxGridCutoffRad(gridded))
    const parabolic = { ...softboxDefaultsFor('parabolic'), frontDiffusion: false }
    const half = softboxBeamHalfRad(parabolic)
    expect(half).toBeLessThan(Math.PI / 2)
    expect(softboxProfile(Math.cos(half), parabolic)).toBeCloseTo(BEAM_END_SHARE, 9)
  })
  it('a grid letting all its spill through (spill control 0) ends nothing: the beam is the box\'s without a grid', () => {
    expect(softboxBeamHalfRad({ ...SOFTBOX_DEFAULTS, grid: true, gridDeg: 20, spillControl: 0 })).toBe(Math.PI / 2)
    const parabolic = { ...softboxDefaultsFor('parabolic'), frontDiffusion: false }
    expect(softboxBeamHalfRad({ ...parabolic, grid: true, gridDeg: 20, spillControl: 0 })).toBe(softboxBeamHalfRad(parabolic))
  })
})

describe('the soft box record', () => {
  it('defaults match the spec table', () =>
    expect(SOFTBOX_DEFAULTS).toMatchObject({ kind: 'softbox', enabled: true, shape: 'rectangle', widthCm: 90, heightCm: 120, depthCm: 45, keepAspect: false, frontDiffusion: true, innerDiffusion: true, diffusionStrength: 1, interior: 'silver', reflectiveEfficiency: 0.9, grid: false, gridDeg: 40, spillControl: 1, rollDeg: 0, showBody: true }))

  it('the defaults are a valid record', () => expect(SoftboxSchema.parse(SOFTBOX_DEFAULTS)).toEqual(SOFTBOX_DEFAULTS))

  it('shape defaults', () => {
    expect(softboxDefaultsFor('rectangle')).toEqual(SOFTBOX_DEFAULTS)
    expect(softboxDefaultsFor('square')).toMatchObject({ shape: 'square', widthCm: 90, heightCm: 90, depthCm: 45 })
    expect(softboxDefaultsFor('strip')).toMatchObject({ shape: 'strip', widthCm: 30, heightCm: 120 })
    expect(softboxDefaultsFor('octagon')).toMatchObject({ shape: 'octagon', widthCm: 120, heightCm: 120 })
    expect(softboxDefaultsFor('parabolic')).toMatchObject({ shape: 'parabolic', widthCm: 120, heightCm: 120, depthCm: 90 })
    for (const s of SOFTBOX_SHAPES) expect(SoftboxSchema.safeParse(softboxDefaultsFor(s)).success).toBe(true)
  })

  it('schema rejects out-of-range sizes and grid angles', () => {
    expect(SoftboxSchema.safeParse({ ...SOFTBOX_DEFAULTS, widthCm: 19 }).success).toBe(false)
    expect(SoftboxSchema.safeParse({ ...SOFTBOX_DEFAULTS, heightCm: 201 }).success).toBe(false)
    expect(SoftboxSchema.safeParse({ ...SOFTBOX_DEFAULTS, depthCm: 9 }).success).toBe(false)
    expect(SoftboxSchema.safeParse({ ...SOFTBOX_DEFAULTS, gridDeg: 35 }).success).toBe(false)
    expect(SoftboxSchema.safeParse({ ...SOFTBOX_DEFAULTS, reflectiveEfficiency: 1.1 }).success).toBe(false)
    expect(SoftboxSchema.safeParse({ ...SOFTBOX_DEFAULTS, widthCm: Number.NaN }).success).toBe(false)
    for (const g of GRID_DEGS) expect(SoftboxSchema.safeParse({ ...SOFTBOX_DEFAULTS, gridDeg: g }).success).toBe(true)
  })

  it('keep aspect clamps both sides with the ratio kept', () =>
    expect(resizeSoftbox({ ...SOFTBOX_DEFAULTS, widthCm: 90, heightCm: 180, keepAspect: true }, { widthCm: 200 })).toMatchObject({ widthCm: 100, heightCm: 200 }))

  it('square keeps width = height', () => expect(resizeSoftbox(softboxDefaultsFor('square'), { heightCm: 60 })).toMatchObject({ widthCm: 60, heightCm: 60 }))

  it('without a lock each side is clamped on its own', () =>
    expect(resizeSoftbox(SOFTBOX_DEFAULTS, { widthCm: 250, heightCm: 5 })).toMatchObject({ widthCm: 200, heightCm: 20 }))
})

describe('output factor', () => {
  it('diffusion at full strength costs 1.5 stops', () => expect(softboxOutputFactor(bare) / softboxOutputFactor(SOFTBOX_DEFAULTS)).toBeCloseTo(2 ** 1.5, 9))

  it('half strength costs half the stops', () => {
    const half = { ...SOFTBOX_DEFAULTS, diffusionStrength: 0.5 }
    expect(softboxOutputFactor(bare) / softboxOutputFactor(half)).toBeCloseTo(2 ** 0.75, 9)
  })

  it('the inner baffle costs ½ stop, the front 1 stop', () => {
    expect(softboxOutputFactor(bare) / softboxOutputFactor({ ...bare, innerDiffusion: true })).toBeCloseTo(2 ** 0.5, 9)
    expect(softboxOutputFactor(bare) / softboxOutputFactor({ ...bare, frontDiffusion: true })).toBeCloseTo(2, 9)
  })

  it('higher efficiency and shallower boxes give more light', () => {
    expect(softboxOutputFactor({ ...SOFTBOX_DEFAULTS, reflectiveEfficiency: 0.95 })).toBeGreaterThan(softboxOutputFactor(SOFTBOX_DEFAULTS))
    expect(softboxOutputFactor({ ...SOFTBOX_DEFAULTS, depthCm: 20 })).toBeGreaterThan(softboxOutputFactor({ ...SOFTBOX_DEFAULTS, depthCm: 80 }))
  })

  it('a perfect bare interior loses nothing', () => expect(softboxOutputFactor({ ...bare, reflectiveEfficiency: 1 })).toBeCloseTo(1, 12))

  it('output factor is in (0, 1] everywhere', () => {
    for (const shape of SOFTBOX_SHAPES)
      for (const widthCm of [20, 200])
        for (const heightCm of [20, 200])
          for (const depthCm of [10, 100])
            for (const reflectiveEfficiency of [0, 1])
              for (const frontDiffusion of [false, true])
                for (const innerDiffusion of [false, true])
                  for (const grid of [false, true])
                    for (const gridDeg of GRID_DEGS)
                      for (const spillControl of [0, 1]) {
                        const f = softboxOutputFactor({ ...SOFTBOX_DEFAULTS, shape, widthCm, heightCm, depthCm, reflectiveEfficiency, frontDiffusion, innerDiffusion, grid, gridDeg, spillControl })
                        expect(f).toBeGreaterThan(0)
                        expect(f).toBeLessThanOrEqual(1)
                      }
  })

  it('out-of-range and NaN input stays in (0, 1]', () => {
    const f = softboxOutputFactor({ ...SOFTBOX_DEFAULTS, widthCm: Number.NaN, depthCm: -5, reflectiveEfficiency: 7, diffusionStrength: Number.NaN })
    expect(f).toBeGreaterThan(0)
    expect(f).toBeLessThanOrEqual(1)
  })
})

describe('uniformity and the emitting face', () => {
  it('uniformity is 1 at full diffusion for both interiors', () => {
    expect(softboxUniformity(SOFTBOX_DEFAULTS)).toBe(1)
    expect(softboxUniformity({ ...SOFTBOX_DEFAULTS, interior: 'white', reflectiveEfficiency: 0.8 })).toBe(1)
  })

  it('less diffusion is less uniform, silver more so', () => {
    const p = { ...SOFTBOX_DEFAULTS, diffusionStrength: 0.3 }
    expect(softboxUniformity(p)).toBeLessThan(1)
    expect(softboxUniformity(p)).toBeLessThan(softboxUniformity({ ...p, interior: 'white' }))
    expect(softboxUniformity({ ...SOFTBOX_DEFAULTS, innerDiffusion: false })).toBeLessThan(1)
    expect(softboxUniformity(bare)).toBeLessThan(softboxUniformity(p))
    expect(softboxUniformity(bare)).toBeGreaterThan(0)
  })

  it('face areas by shape', () => {
    expect(area(softboxFace(SOFTBOX_DEFAULTS))).toBeCloseTo(1.08, 9)
    expect(area(softboxFace(softboxDefaultsFor('square')))).toBeCloseTo(0.81, 9)
    expect(area(softboxFace(softboxDefaultsFor('strip')))).toBeCloseTo(0.36, 9)
    const o = softboxDefaultsFor('octagon')
    expect(area(softboxFace(o))).toBeCloseTo(2 * (Math.SQRT2 - 1) * 1.2 * 1.2, 6)
    const p = softboxDefaultsFor('parabolic')
    expect(area(softboxFace(p))).toBeCloseTo((Math.PI / 4) * 1.44, 6)
  })

  it('face keeps the aspect and shrinks by √u', () => {
    for (const shape of SOFTBOX_SHAPES) {
      const box: Softbox = { ...SOFTBOX_DEFAULTS, shape, widthCm: 60, heightCm: 150, diffusionStrength: 0.2 }
      const full = softboxFace({ ...box, diffusionStrength: 1 })
      const face = softboxFace(box)
      const u = softboxUniformity(box)
      expect(u).toBeLessThan(1)
      expect(face.widthM / face.heightM).toBeCloseTo(60 / 150, 9)
      expect(area(face)).toBeCloseTo(area(full) * u, 9)
    }
  })

  it('the face is rolled by rollDeg', () => expect(softboxFace({ ...SOFTBOX_DEFAULTS, rollDeg: 90 }).rollRad).toBeCloseTo(Math.PI / 2, 12))
})

describe('angular profile and grid', () => {
  it('profile without grid is Lambertian', () => [1, 0.8, 0.3, 0].forEach((c) => expect(softboxProfile(c, SOFTBOX_DEFAULTS)).toBeCloseTo(c, 9)))

  it('the prepared profile (constants worked out once) is the profile, exactly', () => {
    const boxes: Softbox[] = [SOFTBOX_DEFAULTS, { ...SOFTBOX_DEFAULTS, grid: true, gridDeg: 30, spillControl: 0.5 }, { ...softboxDefaultsFor('parabolic'), frontDiffusion: false, grid: true, gridDeg: 20 }]
    for (const box of boxes) {
      const prepared = softboxProfileFor(box)
      for (const c of [-0.5, 0, 0.1, 0.5, 0.8, 0.9, 0.95, 0.99, 1, 1.2, Number.NaN]) expect(prepared(c)).toBe(softboxProfile(c, box))
    }
  })

  it('behind the face and NaN give 0', () => {
    expect(softboxProfile(-0.5, SOFTBOX_DEFAULTS)).toBe(0)
    expect(softboxProfile(Number.NaN, SOFTBOX_DEFAULTS)).toBe(0)
  })

  it('a 40° grid with full spill control cuts beyond its edge', () => {
    const g = { ...SOFTBOX_DEFAULTS, grid: true, gridDeg: 40 as const }
    expect(softboxProfile(1, g)).toBe(1)
    expect(softboxProfile(Math.cos((30 * Math.PI) / 180), g)).toBe(0)
  })

  it('the grid edge falls monotonically through the rated half-angle', () => {
    const g = { ...SOFTBOX_DEFAULTS, grid: true, gridDeg: 40 as const }
    const at = (deg: number) => softboxProfile(Math.cos((deg * Math.PI) / 180), g)
    expect(at(10)).toBeCloseTo(Math.cos((10 * Math.PI) / 180), 12)
    let last = Infinity
    for (let deg = 14; deg <= 26; deg += 0.5) {
      expect(at(deg)).toBeLessThanOrEqual(last)
      last = at(deg)
    }
    expect(at(20)).toBeGreaterThan(0)
    expect(at(20)).toBeLessThan(Math.cos((20 * Math.PI) / 180))
  })

  it('spill control 0 leaves the Lambertian spill', () => {
    const g = { ...SOFTBOX_DEFAULTS, grid: true, spillControl: 0 }
    expect(softboxProfile(0.5, g)).toBeCloseTo(0.5, 9)
  })

  it('partial spill control keeps that share outside the cut-off', () => {
    const g = { ...SOFTBOX_DEFAULTS, grid: true, spillControl: 0.75 }
    expect(softboxProfile(0.5, g)).toBeCloseTo(0.5 * 0.25, 9)
  })

  it('grid share is 1 without a grid', () => {
    expect(softboxGridShare(SOFTBOX_DEFAULTS)).toBe(1)
    expect(softboxGridShare({ ...SOFTBOX_DEFAULTS, grid: true, spillControl: 0 })).toBeCloseTo(1, 12)
  })

  it('grid share equals the integral of the profile over the hemisphere / π', () => {
    for (const gridDeg of GRID_DEGS)
      for (const spillControl of [1, 0.5]) {
        const g: Softbox = { ...SOFTBOX_DEFAULTS, grid: true, gridDeg, spillControl }
        expect(Math.abs(hemisphereIntegral(g) / Math.PI - softboxGridShare(g))).toBeLessThan(1e-3)
      }
    expect(Math.abs(hemisphereIntegral(SOFTBOX_DEFAULTS) / Math.PI - 1)).toBeLessThan(1e-3)
  })

  it('a wider grid keeps more', () => {
    const shares = GRID_DEGS.map((gridDeg) => softboxGridShare({ ...SOFTBOX_DEFAULTS, grid: true, gridDeg }))
    for (let i = 1; i < shares.length; i++) expect(shares[i]!).toBeGreaterThan(shares[i - 1]!)
  })

  it('grid lowers the output factor by its share and not the on-axis', () => {
    const g = { ...SOFTBOX_DEFAULTS, grid: true }
    expect(softboxOutputFactor(g) / softboxOutputFactor(SOFTBOX_DEFAULTS)).toBeCloseTo(softboxGridShare(g), 9)
    expect(softboxProfile(1, g)).toBe(softboxProfile(1, SOFTBOX_DEFAULTS))
  })

  it('parabolic without front diffusion is narrower than Lambertian', () => {
    const p = { ...softboxDefaultsFor('parabolic'), frontDiffusion: false }
    expect(softboxProfile(0.7, p)).toBeLessThan(0.7)
    expect(softboxProfile(1, p)).toBe(1)
  })

  it('the parabolic profile is at half its on-axis value at atan((width/2)/depth)', () => {
    const p = { ...softboxDefaultsFor('parabolic'), frontDiffusion: false }
    expect(softboxProfile(Math.cos(Math.atan(0.6 / 0.9)), p)).toBeCloseTo(0.5, 9)
  })

  it('a shallow parabolic is never wider than Lambertian', () => {
    const p = { ...softboxDefaultsFor('parabolic'), frontDiffusion: false, widthCm: 200, depthCm: 10 }
    expect(softboxProfile(0.5, p)).toBeCloseTo(0.5, 9)
  })

  it('a grid on a narrowed parabolic keeps its share of the narrowed flux', () => {
    const p: Softbox = { ...softboxDefaultsFor('parabolic'), frontDiffusion: false, grid: true, gridDeg: 30 }
    const share = softboxGridShare(p)
    expect(share).toBeGreaterThan(softboxGridShare({ ...p, frontDiffusion: true }))
    expect(share).toBeCloseTo(hemisphereIntegral(p) / hemisphereIntegral({ ...p, grid: false }), 3)
  })
})

describe('on-axis luminance', () => {
  const LUMENS = 10000

  it('a grid does not change the on-axis luminance', () => {
    const open = softboxOnAxisNits(LUMENS, SOFTBOX_DEFAULTS)
    for (const gridDeg of GRID_DEGS)
      for (const spillControl of [1, 0.5]) {
        const g: Softbox = { ...SOFTBOX_DEFAULTS, grid: true, gridDeg, spillControl }
        expect(softboxOnAxisNits(LUMENS, g) / open).toBeCloseTo(1, 9)
      }
  })

  it('the face carries exactly the light that leaves the box', () => {
    const boxes: Softbox[] = [
      SOFTBOX_DEFAULTS,
      { ...SOFTBOX_DEFAULTS, grid: true, gridDeg: 30 },
      { ...softboxDefaultsFor('parabolic'), frontDiffusion: false },
      { ...softboxDefaultsFor('parabolic'), frontDiffusion: false, grid: true, gridDeg: 40, spillControl: 0.5 },
      { ...SOFTBOX_DEFAULTS, diffusionStrength: 0.3, interior: 'white' },
    ]
    for (const box of boxes) {
      // The profile is the relative intensity (it already holds the face's projected area, cosθ), so flux = L₀·A·∫ profile dω.
      const flux = softboxOnAxisNits(LUMENS, box) * area(softboxFace(box)) * hemisphereIntegral(box)
      expect(Math.abs(flux / (LUMENS * softboxOutputFactor(box)) - 1)).toBeLessThan(1e-3)
    }
  })

  it('the default box is a Lambertian face of 1.08 m²', () =>
    expect(softboxOnAxisNits(LUMENS, SOFTBOX_DEFAULTS)).toBeCloseTo((LUMENS * softboxOutputFactor(SOFTBOX_DEFAULTS)) / (Math.PI * 1.08), 9))

  it('a narrowed parabolic is brighter on-axis than the same box diffused, for the same light leaving', () => {
    const p = { ...softboxDefaultsFor('parabolic'), frontDiffusion: false }
    const perLumenOut = (b: Softbox) => softboxOnAxisNits(LUMENS, b) / softboxOutputFactor(b)
    expect(perLumenOut(p)).toBeGreaterThan(perLumenOut({ ...p, frontDiffusion: true, diffusionStrength: 0 }))
  })

  it('bad lumens give 0', () => {
    expect(softboxOnAxisNits(-5, SOFTBOX_DEFAULTS)).toBe(0)
    expect(softboxOnAxisNits(Number.NaN, SOFTBOX_DEFAULTS)).toBe(0)
    expect(softboxOnAxisNits(Infinity, SOFTBOX_DEFAULTS)).toBe(0)
  })
})

describe('apparent size', () => {
  it('apparent size falls with distance', () => {
    expect(apparentSizeDeg(SOFTBOX_DEFAULTS, 1.5)).toBeCloseTo(2 * Math.atan(0.6 / 1.5) * (180 / Math.PI), 6)
    expect(apparentSizeDeg(SOFTBOX_DEFAULTS, 3)).toBeLessThan(apparentSizeDeg(SOFTBOX_DEFAULTS, 1.5))
  })

  it('at zero or bad distance it is the full hemisphere', () => {
    expect(apparentSizeDeg(SOFTBOX_DEFAULTS, 0)).toBe(180)
    expect(apparentSizeDeg(SOFTBOX_DEFAULTS, Number.NaN)).toBe(180)
  })
})

describe('the modifier union', () => {
  it('lists the soft box with its label and default', () => {
    expect(MODIFIER_KINDS).toEqual(['softbox'])
    expect(MODIFIER_LABELS.softbox).toBe('Soft box')
    expect(defaultModifier('softbox')).toEqual(SOFTBOX_DEFAULTS)
    expect(defaultModifier('softbox')).not.toBe(SOFTBOX_DEFAULTS)
  })

  it('parses a soft box and rejects an unknown kind', () => {
    expect(ModifierSchema.safeParse(SOFTBOX_DEFAULTS).success).toBe(true)
    expect(ModifierSchema.safeParse({ ...SOFTBOX_DEFAULTS, kind: 'umbrella' }).success).toBe(false)
  })
})
