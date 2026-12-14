import { describe, expect, it } from 'vitest'
import { blockerDistanceForPenumbra, effectiveSourceSizeM, penumbraWidth } from './penumbra'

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
