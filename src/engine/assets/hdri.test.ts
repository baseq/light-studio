import { readFileSync } from 'node:fs'
import { upIrradianceOfEquirect } from '../../core/light/irradiance'
import { decodeHdri, hdriTexture, hdriUpIrradiance, isExr } from './hdri'
import { makeExr, makeHdr } from './hdriTestData'

const file = (name: string) => {
  const b = readFileSync(`public/hdri/${name}.hdr`)
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer
}

describe('decodeHdri', () => {
  it('keeps row 0 at the zenith: a bright top half and a dark bottom half give a large irradiance', () => {
    const image = decodeHdri(makeHdr(64, 32, (_x, y) => (y < 16 ? [8, 8, 8] : [0.01, 0.01, 0.01])))
    expect(image.width).toBe(64)
    expect(image.height).toBe(32)
    expect(image.rgba[0]).toBeGreaterThan(7) // first pixel of the first row is bright
    // A uniform sky of luminance 8 gives pi * 8 (RGBE quantises a little).
    expect(hdriUpIrradiance(image)).toBeGreaterThan(Math.PI * 8 * 0.95)
    expect(hdriUpIrradiance(image)).toBeLessThan(Math.PI * 8 * 1.05)
  })

  it('a dark top half and a bright bottom half give almost none', () => {
    const image = decodeHdri(makeHdr(64, 32, (_x, y) => (y < 16 ? [0.01, 0.01, 0.01] : [8, 8, 8])))
    expect(hdriUpIrradiance(image)).toBeLessThan(0.1)
  })

  it('reads an EXR with row 0 at the zenith too (the loader returns its rows bottom first)', () => {
    const bright = decodeHdri(makeExr(64, 32, (_x, y) => (y < 16 ? [8, 8, 8] : [0.01, 0.01, 0.01])))
    expect(isExr(makeExr(8, 2, () => [1, 1, 1]))).toBe(true)
    expect(bright.rgba[0]).toBeCloseTo(8, 5)
    expect(hdriUpIrradiance(bright)).toBeGreaterThan(Math.PI * 8 * 0.99)
    const dark = decodeHdri(makeExr(64, 32, (_x, y) => (y < 16 ? [0.01, 0.01, 0.01] : [8, 8, 8])))
    expect(hdriUpIrradiance(dark)).toBeLessThan(0.1)
  })

  it('does not take a Radiance file for an EXR, and rejects bytes that are neither', () => {
    expect(isExr(makeHdr(16, 4, () => [1, 1, 1]))).toBe(false)
    expect(() => decodeHdri(new TextEncoder().encode('not an image').buffer as ArrayBuffer)).toThrow()
  })

  it('makes a half-float equirectangular texture that keeps its values', () => {
    const texture = hdriTexture(decodeHdri(makeHdr(16, 8, () => [2, 2, 2])))
    expect(texture.image.width).toBe(16)
    expect((texture.image.data as Uint16Array).length).toBe(16 * 8 * 4)
    texture.dispose()
  })

  it('reads a bundled file with a plausible irradiance', () => {
    const image = decodeHdri(file('overcast'))
    expect(image.width).toBe(1024)
    expect(hdriUpIrradiance(image)).toBeGreaterThan(0)
    expect(hdriUpIrradiance(image)).toBe(upIrradianceOfEquirect(image.rgba, image.width, image.height, 4))
  })
})
