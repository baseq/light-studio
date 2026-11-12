import * as THREE from 'three'
import { EXRLoader } from 'three/examples/jsm/loaders/EXRLoader.js'
import { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js'
import { upIrradianceOfEquirect } from '../../core/light/irradiance'

/** Largest image accepted: 4096 by 2048 pixels (a 4k HDRI is 128 MB as float32). */
export const MAX_HDRI_PIXELS = 4096 * 2048

/** A decoded environment image: linear RGBA floats, row 0 at the zenith (the top of the equirectangular image). */
export type HdriImage = { width: number; height: number; rgba: Float32Array }

const EXR_MAGIC = [0x76, 0x2f, 0x31, 0x01]

export const isExr = (data: ArrayBuffer): boolean => data.byteLength >= 4 && EXR_MAGIC.every((b, i) => new Uint8Array(data, 0, 4)[i] === b)

/**
 * Decodes a Radiance .hdr or an OpenEXR file (told apart by their first bytes, not the file name) to float data with row 0 at the zenith.
 * The Radiance loader returns the rows in file order, top first. The EXR loader returns them bottom first (it flips the image for
 * WebGL's convention), so those are flipped back. Throws when the bytes are not a readable image or are larger than `MAX_HDRI_PIXELS`.
 */
export function decodeHdri(data: ArrayBuffer): HdriImage {
  const exr = isExr(data)
  const parsed: { width?: number; height?: number; data?: unknown } = exr
    ? new EXRLoader().setDataType(THREE.FloatType).parse(data)
    : new HDRLoader().setDataType(THREE.FloatType).parse(data)
  const { width = 0, height = 0 } = parsed
  const rgba = parsed.data
  if (!(rgba instanceof Float32Array) || width < 1 || height < 1 || rgba.length < width * height * 4) throw new Error('Not a readable HDRI image')
  if (width * height > MAX_HDRI_PIXELS) throw new Error('The HDRI image is too large')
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
 * The image as a half-float equirectangular texture, linear, for image-based lighting and the background. Half float filters without an
 * extension. Values are clamped to the half-float maximum (65504).
 */
export function hdriTexture(image: HdriImage): THREE.DataTexture {
  const half = new Uint16Array(image.rgba.length)
  for (let i = 0; i < half.length; i++) half[i] = THREE.DataUtils.toHalfFloat(Math.min(65504, Math.max(0, image.rgba[i] as number)))
  const texture = new THREE.DataTexture(half, image.width, image.height, THREE.RGBAFormat, THREE.HalfFloatType)
  texture.mapping = THREE.EquirectangularReflectionMapping
  texture.colorSpace = THREE.LinearSRGBColorSpace
  texture.minFilter = THREE.LinearFilter
  texture.magFilter = THREE.LinearFilter
  texture.generateMipmaps = false
  texture.flipY = true // row 0 is the top of the image
  texture.needsUpdate = true
  return texture
}
