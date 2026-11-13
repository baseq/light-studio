import { describe, expect, it } from 'vitest'
import { hashTile, packHash } from './tileHash'

/** The float32 bits of a half float widened to float32 (what a half-float image's texelFetch returns): the low 13 bits are zero. */
function widenedHalf(bits: number): number {
  const sign = (bits >> 15) & 1
  const exp = (bits >> 10) & 31
  const mant = bits & 1023
  // Normal halves only (the test's colours are): exponent rebiased from 15 to 127, mantissa moved up by 13 bits.
  return ((sign << 31) | ((exp - 15 + 127) << 23) | (mant << 13)) >>> 0
}

/** A deterministic random generator (mulberry32), so the test is the same every run. */
function random(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

describe('the change test hash of a tile', () => {
  it('1000 random one-ulp changes of a single channel of a half-float colour each change both words, and the packed hash on both paths', () => {
    const next = random(12345)
    const tile = 16 * 16
    // Per pixel: r, g, b, a and the depth's bits.
    const words = new Uint32Array(tile * 5)
    for (let i = 0; i < tile; i++) {
      for (let c = 0; c < 4; c++) words[i * 5 + c] = widenedHalf((15 << 10) | Math.floor(next() * 1024) | (c === 3 ? 0 : Math.floor(next() * 4) << 10))
      words[i * 5 + 4] = Math.floor(next() * 4294967296) >>> 0
    }
    const [b1, b2] = hashTile(words)
    const before = [packHash(b1, b2, true).join(), packHash(b1, b2, false).join()]
    for (let k = 0; k < 1000; k++) {
      const pixel = Math.floor(next() * tile)
      const channel = Math.floor(next() * 4)
      const at = pixel * 5 + channel
      const old = words[at]!
      // One ulp of the half float: one step of bit 13 of its widened float32.
      words[at] = (old + (next() < 0.5 ? -1 : 1) * (1 << 13)) >>> 0
      const [h1, h2] = hashTile(words)
      expect(h1, `change ${k}`).not.toBe(b1)
      expect(h2, `change ${k}`).not.toBe(b2)
      expect(packHash(h1, h2, true).join(), `change ${k}`).not.toBe(before[0])
      expect(packHash(h1, h2, false).join(), `change ${k}`).not.toBe(before[1])
      words[at] = old
    }
  })

  it('every bit of both words depends on the colours, with the depth unchanged (the zero low bits of widened half floats mixed in)', () => {
    const next = random(777)
    const seen = [new Set<number>(), new Set<number>()]
    const ones = new Array<number>(64).fill(0)
    const tiles = 200
    for (let n = 0; n < tiles; n++) {
      const words = new Uint32Array(64 * 5)
      // The depth the same in every tile (a light changed, nothing moved): only the colours differ.
      for (let i = 0; i < words.length; i++) words[i] = i % 5 === 4 ? 0x3f7fd000 + i : widenedHalf((15 << 10) | Math.floor(next() * 1024))
      const h = hashTile(words)
      for (let w = 0; w < 2; w++) {
        seen[w]!.add(h[w]! & 0x1fff)
        for (let b = 0; b < 32; b++) ones[w * 32 + b] = ones[w * 32 + b]! + ((h[w]! >>> b) & 1)
      }
    }
    // Each bit is set in about half of the tiles; the low 13 bits take many values.
    for (let b = 0; b < 64; b++) expect(Math.abs(ones[b]! / tiles - 0.5), `bit ${b}`).toBeLessThan(0.15)
    for (const s of seen) expect(s.size).toBeGreaterThan(190)
  })

  it('packs both words on both paths, each piece an integer the target holds exactly', () => {
    const wide = packHash(0xffffffff, 0xffffffff, true)
    expect(wide).toEqual([65535, 65535, 65535, 65535])
    const half = packHash(0xffffffff, 0xffffffff, false)
    // Half float holds integers up to 2048 exactly: 11 bits a channel, 44 bits in all (h1's 32 and 12 of h2's).
    for (const v of half) expect(v).toBeLessThanOrEqual(2047)
    expect(packHash(0, 1, false)).not.toEqual(packHash(0, 0, false))
    expect(packHash(0, 1 << 11, false)).not.toEqual(packHash(0, 0, false))
  })
})
