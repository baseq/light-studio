import { readFileSync } from 'node:fs'
import { upIrradianceOfEquirect } from '../../core/light/irradiance'
import * as THREE from 'three'
import { decodeHdri, hdriNormalisation, hdriTexture, hdriUpIrradiance, HdriError, isExr, readHdriSize } from './hdri'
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

  it('reads a bundled file with a plausible irradiance', () => {
    const image = decodeHdri(file('overcast'))
    expect(image.width).toBe(1024)
    expect(hdriUpIrradiance(image)).toBeGreaterThan(0)
    expect(hdriUpIrradiance(image)).toBe(upIrradianceOfEquirect(image.rgba, image.width, image.height, 4))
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

describe('hdriNormalisation: the closed-form clamp scale against a brute-force bisection', () => {
  const HALF_MAX = 65504
  /** Written separately from the implementation: bisect on the scale k for up-irradiance of min(HALF_MAX, v * k) = 1. */
  function bruteForceScale(image: { width: number; height: number; rgba: Float32Array }): number {
    const scratch = new Float32Array(image.rgba.length)
    const irradiance = (k: number) => {
      for (let i = 0; i < scratch.length; i++) scratch[i] = Math.min(HALF_MAX, (image.rgba[i] as number) * k)
      return upIrradianceOfEquirect(scratch, image.width, image.height, 4)
    }
    let low = 1 / upIrradianceOfEquirect(image.rgba, image.width, image.height, 4)
    let high = low * 2
    while (irradiance(high) < 1) {
      low = high
      high *= 2
    }
    for (let i = 0; i < 80; i++) {
      const mid = (low + high) / 2
      if (irradiance(mid) < 1) low = mid
      else high = mid
    }
    return (low + high) / 2
  }

  function image(width: number, height: number, fill: number, paint: (set: (x: number, y: number, v: number) => void) => void) {
    const rgba = new Float32Array(width * height * 4).fill(fill)
    paint((x, y, v) => rgba.set([v, v, v, 1], (y * width + x) * 4))
    return { width, height, rgba }
  }

  const cases: [string, ReturnType<typeof image>][] = [
    ['a one-pixel sun', image(2048, 1024, 0.001, (set) => set(700, 256, 1e6))],
    [
      'a 10 x 10 pixel sun with a hot centre',
      image(2048, 1024, 0.001, (set) => {
        for (let y = 250; y < 260; y++) for (let x = 700; x < 710; x++) set(x, y, 1e5)
        set(705, 255, 1e9)
      }),
    ],
    [
      'a bright band across the top rows',
      image(4096, 2048, 0.001, (set) => {
        for (let x = 0; x < 4096; x++) set(x, 0, 1e9)
      }),
    ],
  ]

  it.each(cases)('%s', (_name, img) => {
    const result = hdriNormalisation(img)
    expect(result).not.toBeNull()
    expect(result!.clipped).toBe(true)
    const expected = bruteForceScale(img)
    expect(Math.abs(result!.scale - expected) / expected).toBeLessThan(1e-6)
  }, 60_000)

  it('is the plain 1 / up-irradiance, unclipped, for an image that fits', () => {
    const img = image(64, 32, 2, () => {})
    const result = hdriNormalisation(img)!
    expect(result.clipped).toBe(false)
    expect(result.scale).toBeCloseTo(1 / upIrradianceOfEquirect(img.rgba, 64, 32, 4), 12)
  })

  it('returns null when even every lit entry at the maximum cannot reach unit up-irradiance', () => {
    expect(hdriNormalisation(image(2048, 1024, 0, (set) => set(700, 256, 1e30)))).toBeNull()
  })
})
