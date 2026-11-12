import { downsampleEquirect, equirectNormalisation, equirectUpIrradiance, HALF_FLOAT_MAX } from './equirect'
import { upIrradianceOfEquirect } from './irradiance'

it('the half-float maximum is 65504 and the up-irradiance is the core integral of the image', () => {
  expect(HALF_FLOAT_MAX).toBe(65504)
  const rgba = new Float32Array(16 * 8 * 4).fill(2)
  expect(equirectUpIrradiance({ width: 16, height: 8, rgba })).toBe(upIrradianceOfEquirect(rgba, 16, 8, 4))
})

describe('equirectNormalisation: the closed-form clamp scale against a brute-force bisection', () => {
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
    const result = equirectNormalisation(img)
    expect(result).not.toBeNull()
    expect(result!.clipped).toBe(true)
    const expected = bruteForceScale(img)
    expect(Math.abs(result!.scale - expected) / expected).toBeLessThan(1e-6)
  }, 60_000)

  it('is the plain 1 / up-irradiance, unclipped, for an image that fits', () => {
    const img = image(64, 32, 2, () => {})
    const result = equirectNormalisation(img)!
    expect(result.clipped).toBe(false)
    expect(result.scale).toBeCloseTo(1 / upIrradianceOfEquirect(img.rgba, 64, 32, 4), 12)
  })

  it('returns null when even every lit entry at the maximum cannot reach unit up-irradiance', () => {
    expect(equirectNormalisation(image(2048, 1024, 0, (set) => set(700, 256, 1e30)))).toBeNull()
  })
})

describe('downsampleEquirect: an area (box) filter down to a size limit', () => {
  const sky = (width: number, height: number, pixel: (x: number, y: number) => number) => {
    const rgba = new Float32Array(width * height * 4)
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) rgba.set([pixel(x, y), pixel(x, y) * 0.5, pixel(x, y) * 0.25, 1], (y * width + x) * 4)
    return { width, height, rgba }
  }

  it('returns an image that already fits unchanged', () => {
    const img = sky(64, 32, () => 1)
    expect(downsampleEquirect(img, 2048, 1024)).toBe(img)
  })

  it('halves a 4096 x 2048 image to 2048 x 1024 by averaging each 2 x 2 block, keeping its up-irradiance', () => {
    const img = sky(4096, 2048, (x, y) => (x % 2) + y / 2048 + (x === 1000 && y === 500 ? 1e5 : 0))
    const out = downsampleEquirect(img, 2048, 1024)
    expect([out.width, out.height]).toEqual([2048, 1024])
    // The block at (10, 20) holds x 20..21, y 40..41: x % 2 averages to 0.5, y / 2048 to 40.5 / 2048.
    const i = (20 * 2048 + 10) * 4
    expect(out.rgba[i]).toBeCloseTo(0.5 + 40.5 / 2048, 5)
    expect(out.rgba[i + 1]).toBeCloseTo((0.5 + 40.5 / 2048) * 0.5, 5)
    expect(out.rgba[i + 3]).toBe(1)
    // The area filter keeps the energy of a one-pixel sun: a quarter of it in its block.
    expect(out.rgba[(250 * 2048 + 500) * 4]).toBeCloseTo(1e5 / 4 + 0.5 + 500.5 / 2048, 2)
    const before = equirectUpIrradiance(img)
    expect(Math.abs(equirectUpIrradiance(out) - before) / before).toBeLessThan(1e-3)
  }, 60_000)

  it('handles a size that is not a whole multiple of the limit, weighting partly covered pixels by their overlap', () => {
    const img = sky(3000, 1500, () => 2)
    const out = downsampleEquirect(img, 2048, 1024)
    expect([out.width, out.height]).toEqual([2048, 1024])
    expect(Math.max(...Array.from({ length: 2048 }, (_, x) => Math.abs((out.rgba[(512 * 2048 + x) * 4] as number) - 2)))).toBeLessThan(1e-5)
    const step = sky(3, 1, (x) => (x === 1 ? 3 : 0)) // three pixels to two: [0, 3, 0] over 1.5-pixel bins gives [1, 1]
    const half = downsampleEquirect(step, 2, 1)
    expect(Array.from(half.rgba.filter((_, k) => k % 4 === 0))).toEqual([1, 1])
  })

  it('counts non-finite and negative values as black', () => {
    const img = sky(4, 2, () => 1)
    img.rgba[0] = NaN
    img.rgba[4] = -5
    const out = downsampleEquirect(img, 2, 1)
    expect(out.rgba[0]).toBeCloseTo(0.5, 6)
    expect(Number.isFinite(out.rgba[1] as number)).toBe(true)
  })

  it('normalising the downsampled image gives up-irradiance 1', () => {
    const img = sky(4096, 2048, (x, y) => 1 + Math.sin(x / 300) * 0.5 + (y < 1024 ? 2 : 0))
    const out = downsampleEquirect(img, 2048, 1024)
    const { scale } = equirectNormalisation(out)!
    const scaled = { ...out, rgba: out.rgba.map((v, k) => (k % 4 === 3 ? v : v * scale)) }
    expect(Math.abs(equirectUpIrradiance(scaled) - 1)).toBeLessThan(1e-3)
  }, 60_000)
})
