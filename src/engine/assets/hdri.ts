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
const BISECTION_PASSES = 20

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
 * The image as a half-float equirectangular texture, linear, for image-based lighting and the background, divided by the image's up-irradiance:
 * the texture's own up-irradiance is 1, so scaling it by the document's illuminance in lux (both `environmentIntensity` and
 * `backgroundIntensity`) lights the scene at that many lux. The normalised peak is bounded by the sun's solid angle, but a sun that
 * resolves to a few pixels of a 4k image can still pass the half-float maximum (65504). Then the texels are clamped and the whole image is
 * scaled up until the clamped data again has an up-irradiance of 1 (the sun is clipped, the lighting stays exact), and one warning is logged.
 * Throws HdriError('invalid') for an image with no light above the horizon (nothing to normalise by).
 */
export function hdriTexture(image: HdriImage): { texture: THREE.DataTexture; upIrradiance: number; clipped: boolean } {
  const upIrradiance = hdriUpIrradiance(image)
  if (!(upIrradiance > 0)) throw new HdriError('invalid', 'The image has no light above the horizon')
  const { width, height, rgba } = image
  const finite = (v: number) => (Number.isFinite(v) && v > 0 ? v : 0)
  let scale = 1 / upIrradiance
  let peak = 0
  for (let i = 0; i < rgba.length; i += 4) peak = Math.max(peak, finite(rgba[i] as number), finite(rgba[i + 1] as number), finite(rgba[i + 2] as number))
  const clipped = peak * scale > HALF_MAX
  if (clipped) {
    // The up-irradiance of the clamped data grows with the scale: find the scale at which it is 1. Only the upper half counts.
    const upper = Math.ceil(height / 2) * width * 4
    const scratch = new Float32Array(rgba.length)
    const irradianceAt = (k: number) => {
      for (let i = 0; i < upper; i++) {
        const v = finite(rgba[i] as number)
        scratch[i] = v > 0 ? Math.min(HALF_MAX, v * k) : 0 // (0 * Infinity would be NaN)
      }
      return upIrradianceOfEquirect(scratch, width, height, 4)
    }
    // The most the clamped data can give is every lit pixel at the maximum. An image that does not reach 1 even then (one enormous pixel in
    // an otherwise black image) cannot be calibrated: refuse it rather than light the scene at a fraction of the lux.
    if (irradianceAt(Infinity) < 1) throw new HdriError('invalid', 'The image has too little lit area to calibrate')
    let low = scale
    let high = scale * 2
    while (irradianceAt(high) < 1) {
      low = high
      high *= 2
    }
    // The bracket is a factor of 2 wide; each pass halves it, so 20 passes leave 2e-6, far inside the 1e-3 the calibration needs.
    for (let i = 0; i < BISECTION_PASSES; i++) {
      const mid = (low + high) / 2
      if (irradianceAt(mid) < 1) low = mid
      else high = mid
    }
    scale = (low + high) / 2
    console.warn('The environment image has a sun brighter than half-float textures hold; it was clipped and the rest of the image brightened so the lighting keeps its illuminance.')
  }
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
