import { describe, expect, it } from 'vitest'
import { FRAME_SPOT_SHARE } from '../bounce'
import { areaFlux, emitterOf, type AreaEmitter } from '../emitter'
import { MONO_DEFAULTS } from '../presets'
import { createLight } from '../../schema/factory'
import { SOFTBOX_DEFAULTS, softboxOutputFactor, type Softbox } from './softbox'
import { SOFTBOX_PROXY_PENUMBRA, softboxProxy } from './softboxProxy'

const LUMENS = 20000
const face = (box: Partial<Softbox> = {}): AreaEmitter => {
  const e = emitterOf({ ...createLight('mono', 'M'), ...MONO_DEFAULTS, intensity: LUMENS, modifier: { ...SOFTBOX_DEFAULTS, ...box } })
  if (e.kind !== 'area') throw new Error('not an area')
  return e
}

/** The solid angle three.js's spot of this cone and edge fills at its on-axis candela (as spotCandela counts it: the edge at half). */
function spotSolidAngle(coneDeg: number, penumbra: number): number {
  const half = (coneDeg * Math.PI) / 360
  const inner = half * (1 - penumbra)
  return 2 * Math.PI * (1 - Math.cos(inner) + (Math.cos(inner) - Math.cos(half)) / 2)
}

const BOXES: [string, Partial<Softbox>][] = [
  ['a plain box', {}],
  ['a gridded box', { grid: true, gridDeg: 20 }],
  ['a bare parabolic (narrowed beam)', { shape: 'parabolic', widthCm: 120, heightCm: 120, depthCm: 90, frontDiffusion: false }],
  ['a rolled strip', { shape: 'strip', widthCm: 30, heightCm: 120, rollDeg: 30 }],
]

describe('softboxProxy (the hidden shadow spot behind a soft box face)', () => {
  it.each(BOXES)('the proxy cone covers the face from behind: %s', (_, box) => {
    const e = face(box)
    const p = softboxProxy(e)
    expect(p.offsetBehindM).toBeGreaterThan(0)
    expect(Math.tan((p.coneDeg * Math.PI) / 360) * p.offsetBehindM).toBeGreaterThanOrEqual(Math.max(e.widthM, e.heightM) / 2 - 1e-12)
  })

  it('takes the frame share of the light', () => expect(softboxProxy(face()).share).toBe(FRAME_SPOT_SHARE))

  it.each(BOXES)('proxy + area light flux equals the face flux (lumens x output factor): %s', (_, box) => {
    const e = face(box)
    const p = softboxProxy(e)
    const faceFlux = LUMENS * softboxOutputFactor({ ...SOFTBOX_DEFAULTS, ...box })
    // The emitter's own flux is the light leaving the box (π·nits·A only for a Lambertian face without a grid).
    expect(areaFlux(e)).toBeCloseTo(faceFlux, 6)
    const proxyFlux = p.candela * spotSolidAngle(p.coneDeg, SOFTBOX_PROXY_PENUMBRA)
    expect(Math.abs(proxyFlux + (1 - p.share) * areaFlux(e) - faceFlux) / faceFlux).toBeLessThan(1e-6)
  })

  it('a plain box face is Lambertian: its flux is π·nits·A', () => {
    const e = face()
    expect(areaFlux(e)).toBeCloseTo(Math.PI * e.nits * e.widthM * e.heightM, 6)
  })

  it('a gridded box sends out less than π·nits·A', () => {
    const e = face({ grid: true, gridDeg: 20 })
    expect(areaFlux(e)).toBeLessThan(0.5 * Math.PI * e.nits * e.widthM * e.heightM)
  })

  it('a panel (no box) is Lambertian', () => {
    const e = emitterOf({ ...createLight('panel', 'P'), intensity: 3000, width: 0.5, height: 2 })
    if (e.kind !== 'area') throw new Error('not an area')
    expect(areaFlux(e)).toBeCloseTo(3000, 6)
  })

  it('a dark face gives a dark proxy, never NaN', () => {
    const p = softboxProxy({ ...face(), nits: 0 })
    expect(p.candela).toBe(0)
    expect(Number.isFinite(p.offsetBehindM)).toBe(true)
  })
})
