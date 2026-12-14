import { describe, expect, it } from 'vitest'
import { blockerDistanceForPenumbra, blockerDistanceForPenumbraAlong, effectiveSourceSizeM, faceSourceSizesM, penumbraWidth, penumbraWidthsM, sourceSizeAlongM } from './penumbra'

describe('the penumbra of an area source', () => {
  it('a 1 m source, blocker at 1 m, floor at 2 m: 1 m penumbra', () => expect(penumbraWidth(1, 1, 2)).toBe(1))
  it('contact is sharp', () => expect(penumbraWidth(1, 2, 2)).toBe(0))
  it('bigger or closer source, softer', () => {
    expect(penumbraWidth(1.2, 1, 2)).toBeGreaterThan(penumbraWidth(0.6, 1, 2))
    expect(penumbraWidth(1, 0.5, 1.5)).toBeGreaterThan(penumbraWidth(1, 1, 2))
  })
  it('a receiver at or in front of the blocker has none; a blocker at the source, or a bad input, gives nothing either', () => {
    expect(penumbraWidth(1, 2, 1.5)).toBe(0)
    expect(penumbraWidth(1, 0, 2)).toBe(0)
    expect(penumbraWidth(Number.NaN, 1, 2)).toBe(0)
    expect(penumbraWidth(-1, 1, 2)).toBe(0)
  })
})

describe('the part of a face a blocker sees', () => {
  it('a face without a narrowed beam: the whole face, at any distance', () => {
    expect(effectiveSourceSizeM(1.2, Math.PI / 2, 0.1)).toBe(1.2)
    expect(effectiveSourceSizeM(1.2, Math.PI / 2, 5)).toBe(1.2)
  })
  it('a gridded face: the patch of it whose cells reach the blocker, 2 · d · tan(cut-off), at most the face', () => {
    const cut = (24 * Math.PI) / 180 // a 40° grid's outer cut-off
    expect(effectiveSourceSizeM(1.2, cut, 0.5)).toBeCloseTo(2 * 0.5 * Math.tan(cut), 12) // 0.445 m
    expect(effectiveSourceSizeM(1.2, cut, 2)).toBe(1.2) // 1.78 m: the whole face
    // Closer blocker, smaller patch: a gridded box's shadow hardens up close, where a plain box's softens.
    expect(effectiveSourceSizeM(1.2, cut, 0.3)).toBeLessThan(effectiveSourceSizeM(1.2, cut, 0.6))
  })
})

describe('the blocker distance for a penumbra (the shader inverts the penumbra with it)', () => {
  const cut = (14 * Math.PI) / 180
  for (const [label, beam] of [['plain', Math.PI / 2], ['gridded', cut]] as const) {
    it(`${label}: inverts penumbraWidth of the effective source`, () => {
      for (const dR of [0.8, 2, 3.5])
        for (const dB of [0.1, 0.4, 0.75 * dR, dR]) {
          const w = penumbraWidth(effectiveSourceSizeM(1.2, beam, dB), dB, dR)
          expect(blockerDistanceForPenumbra(w, 1.2, beam, dR)).toBeCloseTo(dB, 9)
        }
    })
  }
  it('no penumbra: a blocker at the receiver; a wider penumbra: a blocker nearer the face', () => {
    expect(blockerDistanceForPenumbra(0, 1, Math.PI / 2, 2)).toBe(2)
    expect(blockerDistanceForPenumbra(0.5, 1, Math.PI / 2, 2)).toBeLessThan(blockerDistanceForPenumbra(0.2, 1, Math.PI / 2, 2))
  })
  it('a gridded face cannot give a penumbra wider than its cells allow: no blocker distance (0, the face)', () => {
    // At most tan(cut) · 2 · dR wide (a blocker at the face sees a point of it): beyond, none.
    expect(blockerDistanceForPenumbra(2 * 2 * Math.tan(cut) + 0.01, 1.2, cut, 2)).toBe(0)
  })
})

describe('a face of two sides: its source size per axis, and along a direction (the shader filters an ellipse)', () => {
  const plain = Math.PI / 2
  const cut = (14 * Math.PI) / 180
  it('a strip: each axis its own side, so its shadow across it is 4 times narrower than along it', () => {
    const s = faceSourceSizesM(0.3, 1.2, plain, 1)
    expect(s).toEqual({ widthM: 0.3, heightM: 1.2 })
    expect(penumbraWidth(s.widthM, 1, 2) / penumbraWidth(s.heightM, 1, 2)).toBeCloseTo(0.25, 12)
  })
  it('a rectangle and a square: each axis its own side', () => {
    expect(faceSourceSizesM(0.9, 0.6, plain, 0.5)).toEqual({ widthM: 0.9, heightM: 0.6 })
    expect(faceSourceSizesM(1.2, 1.2, plain, 0.5)).toEqual({ widthM: 1.2, heightM: 1.2 })
  })
  it('a gridded strip: each axis through effectiveSourceSizeM, so up close both sides are the cells’ patch, far off each its own side', () => {
    const near = faceSourceSizesM(0.3, 1.2, cut, 0.4) // patch 2 · 0.4 · tan 14° = 0.199 m: smaller than either side
    expect(near.widthM).toBeCloseTo(2 * 0.4 * Math.tan(cut), 12)
    expect(near.heightM).toBeCloseTo(2 * 0.4 * Math.tan(cut), 12)
    const mid = faceSourceSizesM(0.3, 1.2, cut, 1.5) // patch 0.748 m: the width whole, the height cut
    expect(mid.widthM).toBe(0.3)
    expect(mid.heightM).toBeCloseTo(effectiveSourceSizeM(1.2, cut, 1.5), 12)
    expect(faceSourceSizesM(0.3, 1.2, cut, 5)).toEqual({ widthM: 0.3, heightM: 1.2 })
  })
  it('the penumbra per axis: each axis its own penumbraWidth of its own source size', () => {
    const w = penumbraWidthsM(0.3, 1.2, cut, 1.5, 2.5)
    expect(w.widthM).toBeCloseTo(penumbraWidth(0.3, 1.5, 2.5), 12)
    expect(w.heightM).toBeCloseTo(penumbraWidth(effectiveSourceSizeM(1.2, cut, 1.5), 1.5, 2.5), 12)
    expect(penumbraWidthsM(0.3, 1.2, plain, 2.5, 2.5)).toEqual({ widthM: 0, heightM: 0 }) // contact
  })
  it('along a direction at angle a from the width axis: the ellipse of the two sides, its radius 1 / √((cos a / w)² + (sin a / h)²)', () => {
    expect(sourceSizeAlongM(0.3, 1.2, plain, 1, 0)).toBeCloseTo(0.3, 12)
    expect(sourceSizeAlongM(0.3, 1.2, plain, 1, Math.PI / 2)).toBeCloseTo(1.2, 12)
    expect(sourceSizeAlongM(0.3, 1.2, plain, 1, Math.PI)).toBeCloseTo(0.3, 12)
    const a = Math.PI / 4
    expect(sourceSizeAlongM(0.3, 1.2, plain, 1, a)).toBeCloseTo(1 / Math.hypot(Math.cos(a) / 0.3, Math.sin(a) / 1.2), 12)
    expect(sourceSizeAlongM(0.8, 0.8, plain, 1, 0.7)).toBeCloseTo(0.8, 12) // a square: a circle
    // A narrowed beam holds it to the cells' patch (on an axis, exactly that axis's effectiveSourceSizeM).
    expect(sourceSizeAlongM(0.3, 1.2, cut, 1.5, Math.PI / 2)).toBeCloseTo(effectiveSourceSizeM(1.2, cut, 1.5), 12)
    expect(sourceSizeAlongM(0.3, 1.2, cut, 1.5, 0)).toBeCloseTo(0.3, 12)
  })
  for (const [label, beam] of [['plain', plain], ['gridded', cut]] as const)
    it(`${label}: the blocker distance along a direction inverts the penumbra of the source along it`, () => {
      for (const a of [0, 0.4, Math.PI / 2, 2.5])
        for (const dB of [0.1, 0.5, 1.4]) {
          const w = penumbraWidth(sourceSizeAlongM(0.3, 1.2, beam, dB, a), dB, 2)
          expect(blockerDistanceForPenumbraAlong(w, 0.3, 1.2, beam, a, 2)).toBeCloseTo(dB, 9)
        }
    })
})
