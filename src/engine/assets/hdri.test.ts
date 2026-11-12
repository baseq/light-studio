import { readFileSync } from 'node:fs'
import { upIrradianceOfEquirect } from '../../core/light/irradiance'
import * as THREE from 'three'
import { equirectUpIrradiance } from '../../core/light/equirect'
import { decodeHdri, hdriTexture, HdriError, isExr, readHdriSize } from './hdri'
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
    expect(equirectUpIrradiance(image)).toBeGreaterThan(Math.PI * 8 * 0.95)
    expect(equirectUpIrradiance(image)).toBeLessThan(Math.PI * 8 * 1.05)
  })

  it('a dark top half and a bright bottom half give almost none', () => {
    const image = decodeHdri(makeHdr(64, 32, (_x, y) => (y < 16 ? [0.01, 0.01, 0.01] : [8, 8, 8])))
    expect(equirectUpIrradiance(image)).toBeLessThan(0.1)
  })

  it('reads an EXR with row 0 at the zenith too (the loader returns its rows bottom first)', () => {
    const bright = decodeHdri(makeExr(64, 32, (_x, y) => (y < 16 ? [8, 8, 8] : [0.01, 0.01, 0.01])))
    expect(isExr(makeExr(8, 2, () => [1, 1, 1]))).toBe(true)
    expect(bright.rgba[0]).toBeCloseTo(8, 5)
    expect(equirectUpIrradiance(bright)).toBeGreaterThan(Math.PI * 8 * 0.99)
    const dark = decodeHdri(makeExr(64, 32, (_x, y) => (y < 16 ? [0.01, 0.01, 0.01] : [8, 8, 8])))
    expect(equirectUpIrradiance(dark)).toBeLessThan(0.1)
  })

  it('does not take a Radiance file for an EXR, and rejects bytes that are neither', () => {
    expect(isExr(makeHdr(16, 4, () => [1, 1, 1]))).toBe(false)
    expect(() => decodeHdri(new TextEncoder().encode('not an image').buffer as ArrayBuffer)).toThrow()
  })

  it('reads a bundled file with a plausible irradiance', () => {
    const image = decodeHdri(file('overcast'))
    expect(image.width).toBe(1024)
    expect(equirectUpIrradiance(image)).toBeGreaterThan(0)
    expect(equirectUpIrradiance(image)).toBe(upIrradianceOfEquirect(image.rgba, image.width, image.height, 4))
  })
})

/** The up-irradiance of a texture's half-float data, read back as floats. */
function irradianceOfTexture(texture: THREE.DataTexture): number {
  const half = texture.image.data as Uint16Array
  const rgba = Float32Array.from(half, (h) => THREE.DataUtils.fromHalfFloat(h))
  return upIrradianceOfEquirect(rgba, texture.image.width, texture.image.height, 4)
}

describe('hdriTexture normalises by the up-irradiance', () => {
  it('makes a half-float equirectangular texture whose up-irradiance is 1', () => {
    const { texture, upIrradiance, clipped } = hdriTexture(decodeHdri(makeHdr(64, 32, () => [2, 2, 2])))
    expect(texture.image.width).toBe(64)
    expect(texture.type).toBe(THREE.HalfFloatType)
    expect(upIrradiance).toBeGreaterThan(Math.PI * 2 * 0.95)
    expect(clipped).toBe(false)
    expect(Math.abs(irradianceOfTexture(texture) - 1)).toBeLessThan(1e-3)
    texture.dispose()
  })

  it('keeps the up-irradiance at 1 when a small sun is far above the half-float maximum', () => {
    const width = 2048
    const height = 1024
    const rgba = new Float32Array(width * height * 4).fill(0.001)
    // One sun pixel at 45 degrees from the zenith, 1e6 times brighter than anything else: unscaled it is above 65504, and so is it after
    // dividing by the image's irradiance, since a single 2k pixel carries only about 7e-6 sr.
    const at = (Math.floor(height / 4) * width + 700) * 4
    rgba.set([1e6, 1e6, 1e6, 1], at)
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { texture, clipped } = hdriTexture({ width, height, rgba })
    expect(clipped).toBe(true)
    expect(warn).toHaveBeenCalledTimes(1)
    warn.mockRestore()
    const half = texture.image.data as Uint16Array
    expect(half.reduce((m, h) => Math.max(m, THREE.DataUtils.fromHalfFloat(h)), 0)).toBeLessThanOrEqual(65504)
    expect(Math.abs(irradianceOfTexture(texture) - 1)).toBeLessThan(1e-3)
  })

  it('downsamples a 4096 x 2048 image to a 2048 x 1024 texture whose up-irradiance is 1', () => {
    const width = 4096
    const height = 2048
    const rgba = new Float32Array(width * height * 4)
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const v = (y < height / 2 ? 3 : 0.2) * (1 + 0.5 * Math.sin(x / 97 + y / 61))
        rgba.set([v, v * 0.9, v * 0.8, 1], (y * width + x) * 4)
      }
    }
    rgba.set([5e3, 5e3, 5e3, 1], (400 * width + 1234) * 4) // a small sun
    const { texture } = hdriTexture({ width, height, rgba })
    expect([texture.image.width, texture.image.height]).toEqual([2048, 1024])
    expect((texture.image.data as Uint16Array).length).toBe(2048 * 1024 * 4)
    expect(Math.abs(irradianceOfTexture(texture) - 1)).toBeLessThan(1e-3)
    texture.dispose()
  }, 60_000)

  it('refuses an image that cannot reach unit up-irradiance even with every lit pixel at the half-float maximum', () => {
    const width = 2048
    const height = 1024
    const rgba = new Float32Array(width * height * 4)
    rgba.set([1e30, 1e30, 1e30, 1], (Math.floor(height / 4) * width + 700) * 4) // one enormous pixel in an otherwise black image
    expect(() => hdriTexture({ width, height, rgba })).toThrow(expect.objectContaining({ code: 'invalid' }))
  })

  it('refuses an all-black image instead of dividing by zero', () => {
    expect(() => hdriTexture({ width: 8, height: 4, rgba: new Float32Array(8 * 4 * 4) })).toThrow(HdriError)
    expect(() => hdriTexture({ width: 8, height: 4, rgba: new Float32Array(8 * 4 * 4).fill(NaN) })).toThrow(HdriError)
  })
})

describe('readHdriSize and the size limit', () => {
  const radianceHeader = (w: number, h: number) => new TextEncoder().encode(`#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y ${h} +X ${w}\n`).buffer as ArrayBuffer
  it('reads the Radiance resolution line and the EXR data window from the header alone', () => {
    expect(readHdriSize(radianceHeader(4096, 2048))).toEqual({ width: 4096, height: 2048 })
    expect(readHdriSize(makeExr(40, 20, () => [1, 1, 1]).slice(0, 300))).toEqual({ width: 40, height: 20 })
  })

  it('refuses an image larger than 4096 x 2048 before decoding it, for both formats', () => {
    for (const data of [radianceHeader(8192, 4096), radianceHeader(4096, 4096), makeExr(8192, 2, () => [1, 1, 1]).slice(0, 300)]) {
      expect(() => decodeHdri(data)).toThrow(expect.objectContaining({ code: 'too-large' }))
    }
    // The largest allowed size passes the check (this truncated file then fails as unreadable, not as too large).
    expect(() => decodeHdri(radianceHeader(4096, 2048))).toThrow(expect.objectContaining({ code: 'invalid' }))
  })

  it('returns null for bytes that are not an image header', () => {
    expect(readHdriSize(new TextEncoder().encode('nothing').buffer as ArrayBuffer)).toBeNull()
  })
})
