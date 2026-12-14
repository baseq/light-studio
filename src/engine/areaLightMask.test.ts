import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { areaIlluminanceAt, emitterOf, faceAxes, type AreaEmitter } from '../core/light/emitter'
import { MONO_DEFAULTS } from '../core/light/presets'
import { SOFTBOX_DEFAULTS, softboxDefaultsFor, type Softbox } from '../core/light/modifiers/softbox'
import { createLight } from '../core/schema/factory'
import type { Vec3 } from '../core/schema/types'
import { installAreaLightMask, MASK_SAMPLES, maskAt, maskOf, NO_MASK, rectLightsInRenderOrder, setAreaLightMask, updateAreaLightMasks, areaLightMaskValues } from './areaLightMask'

const face = (box: Partial<Softbox>): AreaEmitter => {
  const e = emitterOf({ ...createLight('mono', 'M'), ...MONO_DEFAULTS, intensity: 20000, modifier: { ...SOFTBOX_DEFAULTS, ...box } })
  if (e.kind !== 'area') throw new Error('not an area')
  return e
}

describe('maskOf (the per-light uniform, from the soft box model)', () => {
  it('maskOf(null) and a box without grid pass everything', () => {
    expect(maskOf(null).cosCut).toBe(-1)
    expect(maskOf(null)).toEqual(NO_MASK)
    expect(maskOf(SOFTBOX_DEFAULTS)).toEqual(NO_MASK)
  })
  it('maskOf a 40° grid cuts at 20°', () => expect(maskOf({ ...SOFTBOX_DEFAULTS, grid: true }).cosCut).toBeCloseTo(Math.cos((20 * Math.PI) / 180), 9))
  it("its edge is the grid's soft edge (half of 8° each side), its spill the box's", () => {
    const m = maskOf({ ...SOFTBOX_DEFAULTS, grid: true, gridDeg: 20, spillControl: 0.5 })
    expect(m.cosCut).toBeCloseTo(Math.cos((10 * Math.PI) / 180), 9)
    expect(m.cosEdge).toBeCloseTo(Math.cos((4 * Math.PI) / 180), 9)
    expect(m.spill).toBe(0.5)
    expect(m.exponent).toBe(1)
  })
  it('a grid letting all its spill through (spill control 0) is no grid', () => expect(maskOf({ ...SOFTBOX_DEFAULTS, grid: true, spillControl: 0 })).toEqual(NO_MASK))
  it('a bare parabolic (narrowed beam) is masked by its exponent, without a grid', () => {
    const m = maskOf({ ...softboxDefaultsFor('parabolic'), frontDiffusion: false })
    expect(m.cosCut).toBe(-1)
    expect(m.exponent).toBeGreaterThan(1)
  })
})

describe('the patched shader', () => {
  it('the patched chunk compiles into MeshStandardMaterial', () => {
    installAreaLightMask()
    installAreaLightMask() // once: a second call changes nothing
    expect(THREE.ShaderChunk.lights_fragment_begin).toContain('rectAreaMask')
    expect(THREE.ShaderChunk.lights_fragment_begin.match(/rectAreaMaskAt/g)).toHaveLength(1)
    expect(THREE.ShaderChunk.lights_fragment_begin).toContain('rectAreaLight.color *= rectAreaMasks[ i ];')
    expect(THREE.ShaderChunk.lights_pars_begin).toContain('uniform vec4 rectAreaMask[ NUM_RECT_AREA_LIGHTS ]')
    // MeshStandardMaterial and MeshPhysicalMaterial share one array of masks, and clone it by reference.
    expect(THREE.ShaderLib.standard.uniforms.rectAreaMask!.value).toBe(areaLightMaskValues())
    expect(THREE.ShaderLib.physical.uniforms.rectAreaMask!.value).toBe(areaLightMaskValues())
    expect(THREE.UniformsUtils.clone(THREE.ShaderLib.standard.uniforms).rectAreaMask!.value).toBe(areaLightMaskValues())
  })
})

const DOWN = { x: 0, y: -1, z: 0 }
const UP = { x: 0, y: 1, z: 0 }
const AT = { x: 0, y: 2, z: 0 }

/**
 * The face of `e` 2 m up, shining down, as three.js gives it to the shader (centre, half-width and half-height vectors along the light's
 * local +X and +Y). The light shines along its local -Z, so its +Y is the meter's height axis reversed (faceAxes: width × height = the
 * direction it shines).
 */
function rect(e: AreaEmitter): { position: Vec3; halfWidth: Vec3; halfHeight: Vec3 } {
  const [ax, ay] = faceAxes(DOWN, e.rollRad)
  const s = (v: Vec3, k: number) => ({ x: v.x * k, y: v.y * k, z: v.z * k })
  return { position: AT, halfWidth: s(ax, e.widthM / 2), halfHeight: s(ay, -e.heightM / 2) }
}

/** The meter's reading of the box over the same face read as a plain (Lambertian) panel: the share the box's profile leaves. */
const meterShare = (e: AreaEmitter, p: Vec3) => areaIlluminanceAt(e, { position: AT, direction: DOWN }, p, UP) / areaIlluminanceAt({ ...e, box: null }, { position: AT, direction: DOWN }, p, UP)

/** A point `distM` below the face (2 m: on the floor), `deg` off its axis in the face's width (x) or height (z) direction. */
const at = (deg: number, dir: 'x' | 'z' = 'x', distM = 2) => {
  const d = distM * Math.tan((deg * Math.PI) / 180)
  return dir === 'x' ? { x: d, y: 2 - distM, z: 0 } : { x: 0, y: 2 - distM, z: d }
}

const BOXES: [string, Partial<Softbox>][] = [
  ['a 20° grid', { grid: true, gridDeg: 20 }],
  ['a 40° grid', { grid: true, gridDeg: 40 }],
  ['a 50° grid at half spill', { grid: true, gridDeg: 50, spillControl: 0.5 }],
  ['a bare parabolic', { ...softboxDefaultsFor('parabolic'), frontDiffusion: false }],
  ['a bare parabolic with a 30° grid', { ...softboxDefaultsFor('parabolic'), frontDiffusion: false, grid: true, gridDeg: 30 }],
]

describe(`maskAt (the shader's mask, ${MASK_SAMPLES}×${MASK_SAMPLES} samples of the face) against the meter's face integral`, () => {
  it('no mask is exactly 1, wherever the point is', () => {
    const e = face({})
    for (const p of [at(0), at(30), at(60), { x: 5, y: 3, z: 0 }]) expect(maskAt(NO_MASK, rect(e), p, UP)).toBe(1)
  })

  it.each(BOXES)('%s: within 10% of the meter wherever both are above 1% of on-axis, from 0.5 m to 4 m', (_, box) => {
    const e = face(box)
    const m = maskOf(e.box)
    let checked = 0
    for (const distM of [0.5, 1, 2, 4]) {
      const onAxis = areaIlluminanceAt(e, { position: AT, direction: DOWN }, at(0, 'x', distM), UP)
      for (const dir of ['x', 'z'] as const) {
        for (const deg of [0, 5, 10, 15, 20, 25, 30, 45, 60]) {
          const p = at(deg, dir, distM)
          const lambert = areaIlluminanceAt({ ...e, box: null }, { position: AT, direction: DOWN }, p, UP)
          const meter = meterShare(e, p) * lambert
          const shader = maskAt(m, rect(e), p, UP) * lambert
          if (meter < 0.01 * onAxis || shader < 0.01 * onAxis) continue
          checked++
          expect(Math.abs(shader / meter - 1), `${distM} m, ${deg}° along ${dir}: shader ${shader}, meter ${meter}`).toBeLessThan(0.1)
        }
      }
    }
    expect(checked).toBeGreaterThanOrEqual(8)
  })

  it('a receiver turned 45° from the face (a subject seen from the side) as well', () => {
    const e = face({ grid: true, gridDeg: 30 })
    const tilted = { x: Math.SQRT1_2, y: Math.SQRT1_2, z: 0 }
    for (const p of [at(0, 'x', 1), at(10, 'x', 1), at(-10, 'x', 1), at(15, 'z', 2)]) {
      const meter = areaIlluminanceAt(e, { position: AT, direction: DOWN }, p, tilted) / areaIlluminanceAt({ ...e, box: null }, { position: AT, direction: DOWN }, p, tilted)
      expect(Math.abs(maskAt(maskOf(e.box), rect(e), p, tilted) / meter - 1), JSON.stringify(p)).toBeLessThan(0.1)
    }
  })

  it('near the face on its axis (0.5 m) under a 20° grid: the lit disc of the face is small, and still found', () => {
    const e = face({ grid: true, gridDeg: 20 })
    const near = at(0, 'x', 0.5)
    expect(meterShare(e, near)).toBeGreaterThan(0.03)
    expect(Math.abs(maskAt(maskOf(e.box), rect(e), near, UP) / meterShare(e, near) - 1)).toBeLessThan(0.1)
  })

  it('a 20° grid at full spill control, 30° off axis from 2 m: dark (the nearest edge of the face is past the cut-off)', () => {
    const e = face({ grid: true, gridDeg: 20 })
    expect(maskAt(maskOf(e.box), rect(e), at(30), UP)).toBe(0)
  })
})

describe('updateAreaLightMasks (the uniform array, in the renderer’s order of rect lights)', () => {
  it('fills each visible rect light on the camera’s layers in scene order; unregistered ones and the rest pass everything', () => {
    const scene = new THREE.Scene()
    const camera = new THREE.PerspectiveCamera()
    const plain = new THREE.RectAreaLight()
    const gridded = new THREE.RectAreaLight()
    const hidden = new THREE.RectAreaLight()
    const otherLayer = new THREE.RectAreaLight()
    otherLayer.layers.set(3)
    const group = new THREE.Group()
    group.visible = false
    group.add(hidden)
    scene.add(plain, group, otherLayer, new THREE.Group().add(gridded))
    const mask = maskOf({ ...SOFTBOX_DEFAULTS, grid: true, gridDeg: 20 })
    setAreaLightMask(gridded, mask)
    setAreaLightMask(hidden, mask)
    setAreaLightMask(otherLayer, mask)
    expect(rectLightsInRenderOrder(scene, camera)).toEqual([plain, gridded])
    updateAreaLightMasks(scene, camera)
    const v = areaLightMaskValues()
    expect([...v.slice(0, 4)]).toEqual([-1, 1, 0, 1])
    expect(v[4]).toBeCloseTo(mask.cosCut, 6)
    expect(v[5]).toBeCloseTo(mask.cosEdge, 6)
    expect(v[6]).toBe(1)
    expect(v[7]).toBe(1)
    expect([...v.slice(8, 12)]).toEqual([-1, 1, 0, 1])
    // A light whose mask is taken off passes everything again.
    setAreaLightMask(gridded, null)
    updateAreaLightMasks(scene, camera)
    expect([...v.slice(4, 8)]).toEqual([-1, 1, 0, 1])
  })
})
