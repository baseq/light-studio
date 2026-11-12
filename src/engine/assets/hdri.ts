import * as THREE from 'three'
import { EXRLoader } from 'three/examples/jsm/loaders/EXRLoader.js'
import { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js'
import { upIrradianceOfEquirect } from '../../core/light/irradiance'

/** Largest image accepted: 4096 by 2048 pixels (a 4k HDRI is 128 MB as float32). */
export const MAX_HDRI_WIDTH = 4096
export const MAX_HDRI_HEIGHT = 2048
export const HDRI_TOO_LARGE_MESSAGE = 'That image is larger than 4096 × 2048. Use a 4k version.'
/** Largest value a half-float texel holds. */
const HALF_MAX = 65504

export type HdriErrorCode = 'too-large' | 'invalid'
export class HdriError extends Error {
  code: HdriErrorCode
  constructor(code: HdriErrorCode, message: string) {
    super(message)
    this.code = code
    this.name = 'HdriError'
  }
}

/** A decoded environment image: linear RGBA floats, row 0 at the zenith (the top of the equirectangular image). */
export type HdriImage = { width: number; height: number; rgba: Float32Array }

const EXR_MAGIC = [0x76, 0x2f, 0x31, 0x01]

export const isExr = (data: ArrayBuffer): boolean => data.byteLength >= 4 && EXR_MAGIC.every((b, i) => new Uint8Array(data, 0, 4)[i] === b)

/**
 * The pixel size from the file header alone: the Radiance resolution line ("-Y 512 +X 1024") or the EXR `dataWindow`. Null when the
 * bytes do not start like either (the decoder then judges them).
 */
export function readHdriSize(data: ArrayBuffer): { width: number; height: number } | null {
  if (isExr(data)) {
    const view = new DataView(data)
    const bytes = new Uint8Array(data)
    const text = (at: number): [string, number] => {
      let end = at
      while (end < bytes.length && bytes[end] !== 0) end++
      return [new TextDecoder('latin1').decode(bytes.subarray(at, end)), end + 1]
    }
    let at = 8
    while (at < bytes.length) {
      const [name, afterName] = text(at)
      if (name === '') return null // end of the header without a dataWindow
      const [, afterType] = text(afterName)
      if (afterType + 4 > bytes.length) return null
      const size = view.getUint32(afterType, true)
      const body = afterType + 4
      if (name === 'dataWindow') {
        if (size < 16 || body + 16 > bytes.length) return null
        return { width: view.getInt32(body + 8, true) - view.getInt32(body, true) + 1, height: view.getInt32(body + 12, true) - view.getInt32(body + 4, true) + 1 }
      }
      at = body + size
    }
    return null
  }
  const head = new TextDecoder('latin1').decode(new Uint8Array(data, 0, Math.min(data.byteLength, 4096)))
  if (!head.startsWith('#?')) return null
  const m = /\n([-+])([YX])\s+(\d+)\s+([-+])([YX])\s+(\d+)\s*\n/.exec(head)
  if (!m || m[2] === m[5]) return null
  const first = Number(m[3])
  const second = Number(m[6])
  return m[2] === 'Y' ? { width: second, height: first } : { width: first, height: second }
}

/**
 * Decodes a Radiance .hdr or an OpenEXR file (told apart by their first bytes, not the file name) to float data with row 0 at the zenith.
 * The Radiance loader returns the rows in file order, top first. The EXR loader returns them bottom first (it flips the image for
 * WebGL's convention), so those are flipped back. Throws HdriError: 'too-large' (judged from the header, before anything is decoded)
 * for an image larger than 4096 by 2048, 'invalid' when the bytes are not a readable image.
 */
export function decodeHdri(data: ArrayBuffer): HdriImage {
  const size = readHdriSize(data)
  if (size && (size.width > MAX_HDRI_WIDTH || size.height > MAX_HDRI_HEIGHT)) throw new HdriError('too-large', HDRI_TOO_LARGE_MESSAGE)
  const exr = isExr(data)
  let parsed: { width?: number; height?: number; data?: unknown }
  try {
    parsed = exr ? new EXRLoader().setDataType(THREE.FloatType).parse(data) : new HDRLoader().setDataType(THREE.FloatType).parse(data)
  } catch (e) {
    throw new HdriError('invalid', e instanceof Error ? e.message : String(e))
  }
  const { width = 0, height = 0 } = parsed
  const rgba = parsed.data
  if (!(rgba instanceof Float32Array) || width < 1 || height < 1 || rgba.length < width * height * 4) throw new HdriError('invalid', 'Not a readable HDRI image')
  if (width > MAX_HDRI_WIDTH || height > MAX_HDRI_HEIGHT) throw new HdriError('too-large', HDRI_TOO_LARGE_MESSAGE)
  if (!exr) return { width, height, rgba }
  const flipped = new Float32Array(rgba.length)
  const stride = width * 4
  for (let y = 0; y < height; y++) flipped.set(rgba.subarray((height - 1 - y) * stride, (height - y) * stride), y * stride)
  return { width, height, rgba: flipped }
}

/** Horizontal illuminance (lux, for an image in nits) that the image gives an upward-facing surface. */
export function hdriUpIrradiance(image: HdriImage): number {
  return upIrradianceOfEquirect(image.rgba, image.width, image.height, 4)
}

/**
 * The weight each channel entry of each row has in the up-irradiance (row weight times the luminance coefficient), taken from the core
 * function itself so the engine holds no formula of its own: a 1-pixel-wide image with a single 1 in one channel of row y has up-irradiance
 * 2 pi cos dTheta sin * coefficient, and a pixel of an image `width` wide has 1 / width of that. Rows at or below the horizon weigh 0.
 */
function entryWeights(width: number, height: number): Float64Array {
  const weights = new Float64Array(height * 3)
  const probe = new Float32Array(height * 3)
  for (let y = 0; y < height; y++) {
    for (let c = 0; c < 3; c++) {
      probe[y * 3 + c] = 1
      weights[y * 3 + c] = upIrradianceOfEquirect(probe, 1, height, 3) / width
      probe[y * 3 + c] = 0
    }
    if (weights[y * 3] === 0 && weights[y * 3 + 1] === 0 && weights[y * 3 + 2] === 0) return weights.subarray(0, y * 3) // the horizon: the rest is below it
  }
  return weights
}

const CLAMP_ROUNDS = 16

/**
 * The scale that makes the image's up-irradiance 1 once its texels are clamped at the half-float maximum H, and whether anything is clamped;
 * null when that cannot be done (even with every lit entry at H the image gives less than 1: one enormous pixel in an otherwise black image).
 *
 * Without clamping the scale is 1 / E, E being the image's up-irradiance. With clamping the irradiance is piecewise linear in the scale k:
 * I(k) = sum of a * min(H, v * k) over the channel entries (value v, weight a), which with the m largest entries clamped is
 * H * A_m + k * (S - V_m) (A_m and V_m the sums of a and of a v over those m, S the sum of a v over all; S - V_m is summed directly from the
 * entries below the m largest, as a difference of large sums would lose the small term). Sorting the entries that can
 * clamp by value and trying m = 0, 1, ... finds the segment whose solution lies inside it: no iteration over the image. Only entries with
 * v * k >= H at the current lower bound k (which starts at 1 / E and only grows) are sorted; if the solution makes another entry clamp,
 * the bound is raised and the candidates collected again. That ends because each round adds an entry; the last round takes them all.
 */
export function hdriNormalisation(image: HdriImage, upIrradiance: number = hdriUpIrradiance(image)): { scale: number; clipped: boolean } | null {
  const { width, height, rgba } = image
  const finite = (v: number) => (Number.isFinite(v) && v > 0 ? v : 0)
  const sum = upIrradiance // S, the up-irradiance without clamping
  if (!(sum > 0)) return null
  let peak = 0
  for (let i = 0; i < rgba.length; i += 4) peak = Math.max(peak, finite(rgba[i] as number), finite(rgba[i + 1] as number), finite(rgba[i + 2] as number))
  let k = 1 / sum
  if (peak * k <= HALF_MAX) return { scale: k, clipped: false }

  const weights = entryWeights(width, height)
  const rows = weights.length / 3
  let total = 0 // the sum of a over the lit entries: the most the clamped image can give is H times this
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4
      for (let c = 0; c < 3; c++) if (finite(rgba[i + c] as number) > 0) total += weights[y * 3 + c] as number
    }
  }
  if (HALF_MAX * total < 1) return null

  for (let round = 0; round <= CLAMP_ROUNDS; round++) {
    const threshold = round < CLAMP_ROUNDS ? HALF_MAX / k : 0 // the last round sorts every lit entry
    const values: number[] = []
    const coefficients: number[] = []
    let restPeak = 0 // the largest entry that is not a candidate
    let restSum = 0 // the weighted sum of the entries that are not candidates (they stay below H)
    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < width; x++) {
        const i = (y * width + x) * 4
        for (let c = 0; c < 3; c++) {
          const v = finite(rgba[i + c] as number)
          if (v === 0) continue
          if (v >= threshold) {
            values.push(v)
            coefficients.push(weights[y * 3 + c] as number)
          } else {
            restSum += (weights[y * 3 + c] as number) * v
            if (v > restPeak) restPeak = v
          }
        }
      }
    }
    const order = Array.from(values.keys()).sort((p, q) => (values[q] as number) - (values[p] as number))
    // The weighted sum of the entries below the m largest candidates is built from the small end, so nothing is a difference of large sums.
    const below = new Float64Array(order.length + 1)
    for (let m = order.length - 1; m >= 0; m--) {
      const e = order[m] as number
      below[m] = (below[m + 1] as number) + (coefficients[e] as number) * (values[e] as number)
    }
    let clampedWeight = 0 // A_m
    let solved: number | null = null
    for (let m = 0; m <= order.length && solved === null; m++) {
      if (m > 0) {
        const e = order[m - 1] as number
        clampedWeight += coefficients[e] as number
      }
      const open = restSum + (below[m] as number) // the weighted sum of the entries still below H
      if (!(open > 0)) continue
      const candidate = (1 - HALF_MAX * clampedWeight) / open
      const lowest = m > 0 ? HALF_MAX / (values[order[m - 1] as number] as number) : 0 // the m-th entry clamps from here
      const highest = m < order.length ? HALF_MAX / (values[order[m] as number] as number) : Infinity
      if (candidate >= lowest * (1 - 1e-12) && candidate <= highest * (1 + 1e-12)) solved = candidate
    }
    if (solved === null) return null // cannot happen once HALF_MAX * total >= 1; refuse rather than guess
    // Exact if no entry outside the candidates clamps at this scale; otherwise raise the lower bound and collect again.
    if (restPeak * solved <= HALF_MAX * (1 + 1e-12)) return { scale: solved, clipped: true }
    k = Math.max(k, solved)
  }
  return null
}

/**
 * The image as a half-float equirectangular texture, linear, for image-based lighting and the background, divided by the image's up-irradiance:
 * the texture's own up-irradiance is 1, so scaling it by the document's illuminance in lux (both `environmentIntensity` and
 * `backgroundIntensity`) lights the scene at that many lux. The normalised peak is bounded by the sun's solid angle, but a sun that
 * resolves to a few pixels of a 4k image can still pass the half-float maximum (65504). Then the texels are clamped and the whole image is
 * scaled up (in closed form, see `hdriNormalisation`) until the clamped data again has an up-irradiance of 1 (the sun is clipped, the lighting
 * stays exact), and one warning is logged.
 * Throws HdriError('invalid') for an image with no light above the horizon (nothing to normalise by).
 */
export function hdriTexture(image: HdriImage): { texture: THREE.DataTexture; upIrradiance: number; clipped: boolean } {
  const upIrradiance = hdriUpIrradiance(image)
  if (!(upIrradiance > 0)) throw new HdriError('invalid', 'The image has no light above the horizon')
  const { width, height, rgba } = image
  const finite = (v: number) => (Number.isFinite(v) && v > 0 ? v : 0)
  // An image that cannot reach unit up-irradiance even with every lit pixel at the maximum cannot be calibrated: refuse it rather than light
  // the scene at a fraction of the lux.
  const normalisation = hdriNormalisation(image, upIrradiance)
  if (!normalisation) throw new HdriError('invalid', 'The image has too little lit area to calibrate')
  const { scale, clipped } = normalisation
  if (clipped) console.warn('The environment image has a sun brighter than half-float textures hold; it was clipped and the rest of the image brightened so the lighting keeps its illuminance.')
  const half = new Uint16Array(rgba.length)
  const one = THREE.DataUtils.toHalfFloat(1)
  for (let i = 0; i < rgba.length; i += 4) {
    half[i] = THREE.DataUtils.toHalfFloat(Math.min(HALF_MAX, finite(rgba[i] as number) * scale))
    half[i + 1] = THREE.DataUtils.toHalfFloat(Math.min(HALF_MAX, finite(rgba[i + 1] as number) * scale))
    half[i + 2] = THREE.DataUtils.toHalfFloat(Math.min(HALF_MAX, finite(rgba[i + 2] as number) * scale))
    half[i + 3] = one
  }
  const texture = new THREE.DataTexture(half, width, height, THREE.RGBAFormat, THREE.HalfFloatType)
  texture.mapping = THREE.EquirectangularReflectionMapping
  texture.colorSpace = THREE.LinearSRGBColorSpace
  texture.minFilter = THREE.LinearFilter
  texture.magFilter = THREE.LinearFilter
  texture.generateMipmaps = false
  texture.flipY = true // row 0 is the top of the image
  texture.needsUpdate = true
  return { texture, upIrradiance, clipped }
}
