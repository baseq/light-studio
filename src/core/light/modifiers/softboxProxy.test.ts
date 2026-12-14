import { describe, expect, it } from 'vitest'
import { FRAME_SPOT_SHARE } from '../bounce'
import { areaFlux, areaIntensityToward, emitterOf, type AreaEmitter } from '../emitter'
import { MONO_DEFAULTS } from '../presets'
import { createLight } from '../../schema/factory'
import { SOFTBOX_DEFAULTS, softboxBeamHalfRad, softboxGridCutoffRad, softboxOutputFactor, softboxProfile, type Softbox } from './softbox'
import { SOFTBOX_PROXY_BEHIND_M, SOFTBOX_PROXY_NEAR_MARGIN_M, softboxProxy, softboxProxyBehindM } from './softboxProxy'

const LUMENS = 20000
const face = (box: Partial<Softbox> = {}): AreaEmitter => {
  const e = emitterOf({ ...createLight('mono', 'M'), ...MONO_DEFAULTS, intensity: LUMENS, modifier: { ...SOFTBOX_DEFAULTS, ...box } })
  if (e.kind !== 'area') throw new Error('not an area')
  return e
}

const smoothstep = (lo: number, hi: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - lo) / (hi - lo)))
  return t * t * (3 - 2 * t)
}

/** three.js's spot falloff (getSpotAttenuation): smoothstep(cos(angle), cos(angle(1 − penumbra)), cosθ), angle the half-angle. */
const spotFalloff = (cosT: number, coneDeg: number, penumbra: number) => {
  const half = (coneDeg * Math.PI) / 360
  return smoothstep(Math.cos(half), Math.cos(half * (1 - penumbra)), cosT)
}

/**
 * What the renderer sends toward θ from the face's axis (far field): the proxy spot, plus the area light, whose angular mask (Task 5,
 * ruling R14: src/engine/areaLightMask.ts) makes it carry the face's profile less what the spot sends, never below nothing. So the two
 * together send the face's intensity wherever the spot does not out-shine it.
 */
function renderedToward(e: AreaEmitter, thetaDeg: number): number {
  const c = Math.cos((thetaDeg * Math.PI) / 180)
  const p = softboxProxy(e)
  const spot = p.candela * spotFalloff(c, p.coneDeg, p.penumbra)
  const area = Math.max(0, e.nits * e.widthM * e.heightM * (e.box ? softboxProfile(c, e.box) : c) - spot)
  return spot + area
}

const stops = (a: number, b: number) => Math.abs(Math.log2(a / b))

const BOXES: [string, Partial<Softbox>][] = [
  ['a plain box', {}],
  ['a 20° grid', { grid: true, gridDeg: 20 }],
  ['a 40° grid', { grid: true, gridDeg: 40 }],
  ['a bare parabolic (narrowed beam)', { shape: 'parabolic', widthCm: 120, heightCm: 120, depthCm: 90, frontDiffusion: false }],
]

describe('softboxProxy (the hidden shadow spot behind a soft box face)', () => {
  it('takes the frame share of the light and stands just behind the face', () => {
    const p = softboxProxy(face())
    expect(p.share).toBe(FRAME_SPOT_SHARE)
    expect(p.offsetBehindM).toBeGreaterThan(0)
    expect(p.offsetBehindM).toBeLessThanOrEqual(0.02)
  })

  it("a narrowed beam's spot stands at the beam's virtual apex, √(A / π) / tan(half-angle) behind the face; a diffused box's 1 cm behind", () => {
    expect(softboxProxy(face()).offsetBehindM).toBe(SOFTBOX_PROXY_BEHIND_M)
    for (const box of [{ grid: true, gridDeg: 20 as const }, { grid: true, gridDeg: 50 as const, spillControl: 0.5 }, BOXES[3]![1]]) {
      const e = face(box)
      const half = softboxBeamHalfRad(e.box!)
      expect(softboxProxyBehindM(e)).toBeCloseTo(Math.sqrt((e.widthM * e.heightM) / Math.PI) / Math.tan(half), 12)
      expect(softboxProxy(e).offsetBehindM).toBe(softboxProxyBehindM(e))
    }
    // A 90 × 120 cm face under a 20° grid (cut-off 14°): the disc of its area (r 0.586 m) seen at 14° from 2.35 m behind it.
    expect(softboxProxy(face({ grid: true, gridDeg: 20 })).offsetBehindM).toBeCloseTo(0.5863 / Math.tan((14 * Math.PI) / 180), 3)
    // A grid at spill control 0 cuts nothing: the spot stays just behind the face.
    expect(softboxProxy(face({ grid: true, gridDeg: 20, spillControl: 0 })).offsetBehindM).toBe(SOFTBOX_PROXY_BEHIND_M)
  })

  it("a set-back spot's shadow camera starts just short of the face (nothing behind the face casts); a spot at the face keeps the fitter's", () => {
    const e = face({ grid: true, gridDeg: 30 })
    const p = softboxProxy(e)
    expect(p.shadowNearM).toBeCloseTo(p.offsetBehindM - SOFTBOX_PROXY_NEAR_MARGIN_M, 12)
    expect(softboxProxy(face()).shadowNearM).toBe(0)
  })

  it('a diffused box: a spot of the whole half space (half-angle 90°), fading over all of it', () => {
    const p = softboxProxy(face())
    expect(p.coneDeg).toBeCloseTo(180, 9)
    expect(p.penumbra).toBe(1)
  })

  it("a gridded box: from its apex the spot lights no further than the face's narrower side does through the grid, with the grid's soft edge", () => {
    for (const gridDeg of [20, 30, 40, 50] as const) {
      const box = { ...SOFTBOX_DEFAULTS, grid: true, gridDeg }
      const e = face(box)
      const p = softboxProxy(e)
      // The lit region at d from the face reaches min(w, h) / 2 + d·tan(cut-off) off the axis; from the apex (r / tan(cut-off) behind the
      // face, r = √(A / π)) a cone of half-angle atan(min(w, h) / 2 / r · tan(cut-off)) reaches exactly that at the face and less beyond.
      const k = Math.min(e.widthM, e.heightM) / 2 / Math.sqrt((e.widthM * e.heightM) / Math.PI)
      const half = (p.coneDeg * Math.PI) / 360
      expect(half).toBeCloseTo(Math.atan(k * Math.tan(softboxGridCutoffRad(box))), 9)
      expect(half).toBeLessThanOrEqual(softboxGridCutoffRad(box))
      for (const d of [0, 0.5, 2, 10]) expect((d + p.offsetBehindM) * Math.tan(half)).toBeLessThanOrEqual(Math.min(e.widthM, e.heightM) / 2 + d * Math.tan(softboxGridCutoffRad(box)) + 1e-9)
      // Its full-strength core ends the grid's edge (8°) inside its end.
      expect((p.coneDeg / 2) * (1 - p.penumbra)).toBeCloseTo((half * 180) / Math.PI - 8, 9)
    }
  })

  it('a grid at spill control 0 lets everything through: the spot is the one without a grid', () => {
    expect(softboxProxy(face({ grid: true, gridDeg: 20, spillControl: 0 }))).toEqual(softboxProxy(face()))
  })

  it('a bare parabolic: the spot, from its apex, ends within where the narrowed profile is down to 1%', () => {
    const e = face(BOXES[3]![1])
    const p = softboxProxy(e)
    const k = Math.min(e.widthM, e.heightM) / 2 / Math.sqrt((e.widthM * e.heightM) / Math.PI)
    expect(p.coneDeg).toBeLessThan(180)
    expect(p.penumbra).toBe(1)
    expect((p.coneDeg * Math.PI) / 360).toBeCloseTo(Math.atan(k * Math.tan(softboxBeamHalfRad(e.box!))), 9)
    expect(softboxProfile(Math.cos(softboxBeamHalfRad(e.box!)), e.box!)).toBeCloseTo(0.01, 9)
  })

  it.each(BOXES)('on the axis the picture gives the face its intensity (within 0.05 stop): %s', (_, box) => {
    const e = face(box)
    expect(stops(renderedToward(e, 0), areaIntensityToward(e, 1))).toBeLessThan(0.05)
    expect(softboxProxy(e).candela).toBeCloseTo(FRAME_SPOT_SHARE * e.nits * e.widthM * e.heightM, 6)
  })

  it.each([30, 60])('a plain box at %i° from its axis: within 0.3 stop of the face', (deg) => {
    const e = face()
    expect(stops(renderedToward(e, deg), areaIntensityToward(e, Math.cos((deg * Math.PI) / 180)))).toBeLessThan(0.3)
  })

  it.each([0.01, 0.5, 0.99])("a 20° grid at spill control %f, beyond its cut-off: the area light carries the face's spill (the spot gives none)", (spillControl) => {
    const e = face({ grid: true, gridDeg: 20, spillControl })
    for (const deg of [20, 30, 60]) expect(stops(renderedToward(e, deg), areaIntensityToward(e, Math.cos((deg * Math.PI) / 180)))).toBeLessThan(1e-9)
  })

  it("a plain box: the proxy and the area light together send out the face's light (within 2%)", () => {
    // A gridded box's flux follows from agreeing on the axis and sharing the grid's edge; its spill beyond the cut-off is the area light's.
    const e = face()
    // ∫ (spot + area light) dω over the half space, midpoint rule.
    let total = 0
    const steps = 4000
    for (let i = 0; i < steps; i++) {
      const t = ((i + 0.5) / steps) * (Math.PI / 2)
      total += renderedToward(e, (t * 180) / Math.PI) * Math.sin(t) * 2 * Math.PI * (Math.PI / 2 / steps)
    }
    const faceFlux = LUMENS * softboxOutputFactor(SOFTBOX_DEFAULTS)
    expect(areaFlux(e)).toBeCloseTo(faceFlux, 6)
    expect(Math.abs(total / faceFlux - 1)).toBeLessThan(0.02)
  })

  it('a gridded box sends out less than π·nits·A; a panel is Lambertian', () => {
    const g = face({ grid: true, gridDeg: 20 })
    expect(areaFlux(g)).toBeLessThan(0.5 * Math.PI * g.nits * g.widthM * g.heightM)
    const e = emitterOf({ ...createLight('panel', 'P'), intensity: 3000, width: 0.5, height: 2 })
    if (e.kind !== 'area') throw new Error('not an area')
    expect(areaFlux(e)).toBeCloseTo(3000, 6)
  })

  it('a dark face gives a dark proxy, never NaN', () => {
    const p = softboxProxy({ ...face(), nits: 0 })
    expect(p.candela).toBe(0)
    expect(Number.isFinite(p.offsetBehindM) && Number.isFinite(p.coneDeg) && Number.isFinite(p.penumbra)).toBe(true)
  })
})
