import { equirectNormalisation, equirectUpIrradiance, HALF_FLOAT_MAX } from './equirect'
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
