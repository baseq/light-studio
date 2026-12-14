import * as THREE from 'three'
import { describe, expect, it, vi } from 'vitest'
import { areaIlluminanceAt, emitterOf, faceAxes, type AreaEmitter } from '../core/light/emitter'
import { MONO_DEFAULTS } from '../core/light/presets'
import { SOFTBOX_DEFAULTS, softboxDefaultsFor, type Softbox } from '../core/light/modifiers/softbox'
import { softboxProxy } from '../core/light/modifiers/softboxProxy'
import { createLight } from '../core/schema/factory'
import type { Vec3 } from '../core/schema/types'
import { areaLightMaskValues, areaLightProxyValues, installAreaLightMask, MASK_SAMPLES, maskAt, maskOf, NO_MASK, rectLightsInRenderOrder, setAreaLightMask, setSpotFacePlane, spotFacePlaneValues, spotLightsInRenderOrder, updateAreaLightMasks } from './areaLightMask'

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
    expect(THREE.ShaderChunk.lights_pars_begin).toContain('uniform vec4 rectAreaProxy[ NUM_RECT_AREA_LIGHTS ]')
    expect(THREE.UniformsUtils.clone(THREE.ShaderLib.physical.uniforms).rectAreaProxy!.value).toBe(areaLightProxyValues())
  })

  it("each spot's direct light is cut by its face plane (ruling R18): nothing behind a soft box's face takes light from its proxy", () => {
    installAreaLightMask()
    expect(THREE.ShaderChunk.lights_fragment_begin).toContain(
      'getSpotLightInfo( spotLight, geometryPosition, directLight );\n\t\tdirectLight.color *= step( 0.0, dot( spotFacePlanes[ i ].xyz, geometryPosition ) + spotFacePlanes[ i ].w );',
    )
    expect(THREE.ShaderChunk.lights_pars_begin).toContain('uniform vec4 spotFacePlanes[ NUM_SPOT_LIGHTS ]')
    expect(THREE.UniformsUtils.clone(THREE.ShaderLib.standard.uniforms).spotFacePlanes!.value).toBe(spotFacePlaneValues())
    expect(THREE.UniformsUtils.clone(THREE.ShaderLib.physical.uniforms).spotFacePlanes!.value).toBe(spotFacePlaneValues())
  })

  it('a chunk that changed throws and leaves the patch uninstalled: a later call with the chunk restored still applies it', async () => {
    vi.resetModules()
    const three = await import('three')
    const fresh = await import('./areaLightMask')
    const chunks = three.ShaderChunk as unknown as Record<string, string>
    const begin = chunks.lights_fragment_begin!
    chunks.lights_fragment_begin = 'changed'
    expect(() => fresh.installAreaLightMask()).toThrow(/cannot be applied/)
    chunks.lights_fragment_begin = begin
    fresh.installAreaLightMask()
    expect(chunks.lights_fragment_begin).toContain('rectAreaMaskAt')
    vi.resetModules()
  })

  it('the plane uniform is declared only where there are spot lights (its loop is the spot loop)', () => {
    installAreaLightMask()
    // The GLSL itself is compiled by the browser (e2e/softbox.spec.ts).
    expect(THREE.ShaderChunk.lights_pars_begin).toMatch(/#if NUM_SPOT_LIGHTS > 0\s+uniform vec4 spotFacePlanes/)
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

  it.each<[string, Partial<Softbox>, Vec3, Vec3]>([
    // The reviewer's cases: the vertical side of a subject close under the box, its horizon through the face.
    ['50° grid, 0.3 m below, 0.3 m off, facing away from the axis', { grid: true, gridDeg: 50 }, { x: 0.3, y: 1.7, z: 0 }, { x: 1, y: 0, z: 0 }],
    ['50° grid, 0.3 m below, 0.3 m off, facing the axis', { grid: true, gridDeg: 50 }, { x: 0.3, y: 1.7, z: 0 }, { x: -1, y: 0, z: 0 }],
    ['50° grid, 0.4 m below, 0.3 m off, facing −x', { grid: true, gridDeg: 50 }, { x: 0.3, y: 1.6, z: 0 }, { x: -1, y: 0, z: 0 }],
    ['30° grid, 0.3 m below, 0.3 m off, facing away from the axis', { grid: true, gridDeg: 30 }, { x: 0.3, y: 1.7, z: 0 }, { x: 1, y: 0, z: 0 }],
    ['30° grid, 0.3 m below, 0.3 m off, facing the axis', { grid: true, gridDeg: 30 }, { x: 0.3, y: 1.7, z: 0 }, { x: -1, y: 0, z: 0 }],
    // More vertical and tilted receivers.
    ['50° grid, 0.3 m below, 0.3 m off along the height, facing +z', { grid: true, gridDeg: 50 }, { x: 0, y: 1.7, z: 0.3 }, { x: 0, y: 0, z: 1 }],
    ['40° grid, 0.6 m below on the axis, facing +x', { grid: true, gridDeg: 40 }, { x: 0, y: 1.4, z: 0 }, { x: 1, y: 0, z: 0 }],
    ['40° grid, 1 m below, 0.2 m off, facing the axis', { grid: true, gridDeg: 40 }, { x: 0.2, y: 1, z: 0 }, { x: -1, y: 0, z: 0 }],
    ['20° grid, 0.5 m below, 0.1 m off, facing +x', { grid: true, gridDeg: 20 }, { x: 0.1, y: 1.5, z: 0 }, { x: 1, y: 0, z: 0 }],
    ['50° grid at half spill, 0.5 m below, 0.6 m off, facing the axis', { grid: true, gridDeg: 50, spillControl: 0.5 }, { x: 0.6, y: 1.5, z: 0 }, { x: -1, y: 0, z: 0 }],
    ['30° grid, 0.4 m below, tilted 60° from up toward +x', { grid: true, gridDeg: 30 }, { x: 0.2, y: 1.6, z: 0.1 }, { x: Math.sin(Math.PI / 3), y: 0.5, z: 0 }],
    ['30° grid, 0.4 m below, tilted 75° from up toward +x', { grid: true, gridDeg: 30 }, { x: -0.1, y: 1.6, z: 0 }, { x: Math.sin((5 * Math.PI) / 12), y: Math.cos((5 * Math.PI) / 12), z: 0 }],
    ['50° grid, 0.4 m below, tilted 100° from up (facing a little down) toward −x', { grid: true, gridDeg: 50 }, { x: 0.3, y: 1.6, z: 0 }, { x: -Math.sin((5 * Math.PI) / 9), y: Math.cos((5 * Math.PI) / 9), z: 0 }],
    ['bare parabolic, 0.4 m below, 0.4 m off, facing the axis', { ...softboxDefaultsFor('parabolic'), frontDiffusion: false }, { x: 0.4, y: 1.6, z: 0 }, { x: -1, y: 0, z: 0 }],
  ])('a receiver whose horizon cuts the face (%s): within 10% of the meter', (_, box, p, n) => {
    const e = face(box)
    const pose = { position: AT, direction: DOWN }
    const floor = areaIlluminanceAt(e, pose, at(0), UP)
    const meter = areaIlluminanceAt(e, pose, p, n)
    const shader = maskAt(maskOf(e.box), rect(e), p, n) * areaIlluminanceAt({ ...e, box: null }, pose, p, n)
    expect(meter, 'the case is lit: above 1% of the on-axis floor').toBeGreaterThan(0.01 * floor)
    expect(Math.abs(shader / meter - 1), `shader ${shader}, meter ${meter}`).toBeLessThan(0.1)
  })

  it('at full spill control the base sums are skipped (their share is 0): the mask is unchanged, the limit of spill → 1', () => {
    const e = face({ ...softboxDefaultsFor('parabolic'), frontDiffusion: false, grid: true, gridDeg: 30, spillControl: 1 })
    const m = maskOf(e.box)
    expect(m.spill).toBe(1)
    expect(m.exponent).toBeGreaterThan(1)
    for (const p of [at(0), at(10), at(20, 'z'), at(0, 'x', 0.5), at(15, 'x', 4)]) {
      const near = maskAt({ ...m, spill: 1 - 1e-9 }, rect(e), p, UP)
      expect(Math.abs(maskAt(m, rect(e), p, UP) - near), JSON.stringify(p)).toBeLessThan(1e-6)
    }
    expect(THREE.ShaderChunk.lights_pars_begin).toContain('if ( mask.w > 1.0 && mask.z < 1.0 ) {')
  })

  it('a 20° grid at full spill control, 30° off axis from 2 m: dark (the nearest edge of the face is past the cut-off)', () => {
    const e = face({ grid: true, gridDeg: 20 })
    expect(maskAt(maskOf(e.box), rect(e), at(30), UP)).toBe(0)
  })
})

/**
 * What the renderer lights a point with for a lamp fitted with the box `e` (lux): the area light at 1 − share of the face's luminance,
 * shaded Lambertian (the meter's 64 × 64 integral of a plain face standing in for three.js's LTC) and scaled by its mask, plus, when the
 * lamp casts, its shadow proxy spot as three.js lights it: candela × smoothstep(cos half, cos(half(1 − penumbra)), cosθ) × cosR / d², from
 * just behind the face's centre.
 */
function rendered(e: AreaEmitter, casts: boolean, p: Vec3, n: Vec3 = UP): number {
  const pose = { position: AT, direction: DOWN }
  const proxy = casts ? softboxProxy(e) : null
  const share = proxy ? proxy.share : 0
  const area = (1 - share) * areaIlluminanceAt({ ...e, box: null }, pose, p, n) * maskAt(maskOf(e.box, proxy), rect(e), p, n)
  if (!proxy) return area
  const d = { x: p.x, y: p.y - (AT.y + proxy.offsetBehindM), z: p.z }
  const dist = Math.hypot(d.x, d.y, d.z)
  const half = (proxy.coneDeg * Math.PI) / 360
  const lo = Math.cos(half)
  const hi = Math.cos(half * (1 - proxy.penumbra))
  const t = Math.min(1, Math.max(0, (-d.y / dist - lo) / (hi - lo)))
  const falloff = -d.y > 0 ? t * t * (3 - 2 * t) : 0
  const cosR = Math.max(0, -(d.x * n.x + d.y * n.y + d.z * n.z) / dist)
  return area + (proxy.candela * falloff * cosR) / (dist * dist)
}

const stops = (a: number, b: number) => Math.abs(Math.log2(a / b))
const meterAt = (e: AreaEmitter, p: Vec3, n: Vec3 = UP) => areaIlluminanceAt(e, { position: AT, direction: DOWN }, p, n)

describe('the shadow proxy and the area light together (ruling R14): the area light carries what the proxy does not', () => {
  it('a lamp that does not cast has no proxy: its mask is the profile alone', () => {
    for (const box of [{}, { grid: true, gridDeg: 20 as const, spillControl: 0.5 }]) {
      const e = face(box)
      expect(maskOf(e.box, null)).toEqual(maskOf(e.box))
      expect(maskOf(e.box, null).proxyShare).toBe(0)
    }
    expect(maskOf(SOFTBOX_DEFAULTS, null)).toEqual(NO_MASK)
  })

  it("a casting lamp's mask carries its proxy's share and cone", () => {
    const e = face({ grid: true, gridDeg: 20, spillControl: 0.5 })
    const proxy = softboxProxy(e)
    const m = maskOf(e.box, proxy)
    expect(m.proxyShare).toBe(proxy.share)
    expect(m.proxyCosOuter).toBeCloseTo(Math.cos((proxy.coneDeg * Math.PI) / 360), 9)
    expect(m.proxyCosInner).toBeCloseTo(Math.cos(((proxy.coneDeg * Math.PI) / 360) * (1 - proxy.penumbra)), 9)
    expect(m.proxyBehindM).toBe(proxy.offsetBehindM)
  })

  it('a 20° grid at half spill, beyond its cut-off: proxy + area light within 0.3 stop of the meter (the area mask exceeds 1 there)', () => {
    const e = face({ grid: true, gridDeg: 20, spillControl: 0.5 })
    for (const p of [at(25), at(30), at(45), at(60), at(30, 'z'), at(45, 'z')]) {
      expect(stops(rendered(e, true, p), meterAt(e, p)), JSON.stringify(p)).toBeLessThan(0.3)
      expect(maskAt(maskOf(e.box, softboxProxy(e)), rect(e), p, UP)).toBeGreaterThan(1)
    }
  })

  it.each<[string, Partial<Softbox>]>([
    ['a plain box', {}],
    ['a 20° grid at half spill', { grid: true, gridDeg: 20, spillControl: 0.5 }],
    ['a 40° grid', { grid: true, gridDeg: 40 }],
  ])('%s, casting, on the floor 2 m below from 0° to 60°: within 0.3 stop of the meter', (_, box) => {
    const e = face(box)
    const onAxis = meterAt(e, at(0))
    for (const dir of ['x', 'z'] as const)
      for (const deg of [0, 10, 20, 30, 45, 60]) {
        const p = at(deg, dir)
        if (meterAt(e, p) < 0.01 * onAxis) continue
        expect(stops(rendered(e, true, p), meterAt(e, p)), `${deg}° along ${dir}`).toBeLessThan(0.3)
      }
  })

  it('continuous as the spill control leaves 0 and reaches 1: the picture moves as the meter does, no jump over 0.1 stop', () => {
    // Beyond the cut-off 1% of spill is a real change where little else gets through (the meter's own reading moves there), so the
    // picture's change is measured against the meter's: log2(render ratio) − log2(meter ratio).
    const grid = { grid: true, gridDeg: 20 as const }
    const [s0, s001, s099, s1] = [0, 0.01, 0.99, 1].map((spillControl) => face({ ...grid, spillControl }))
    const onAxis = meterAt(s1!, at(0))
    const jump = (a: AreaEmitter, b: AreaEmitter, p: Vec3) => Math.abs(Math.log2(rendered(a, true, p) / rendered(b, true, p)) - Math.log2(meterAt(a, p) / meterAt(b, p)))
    for (const dir of ['x', 'z'] as const)
      for (const deg of [0, 5, 10, 15, 20, 25, 30, 45, 60]) {
        const p = at(deg, dir)
        expect(jump(s001!, s0!, p), `0 → 0.01 at ${deg}° along ${dir}`).toBeLessThan(0.1)
        if (meterAt(s1!, p) < 0.01 * onAxis) continue
        expect(jump(s099!, s1!, p), `0.99 → 1 at ${deg}° along ${dir}`).toBeLessThan(0.1)
      }
  })

  it('on the axis the picture is unchanged by the proxy (casting against not, within 0.05 stop) wherever the spot stands for the face', () => {
    // A plain box and a 40° grid from 2 m, a 20° grid from 6 m: the face's whole width is inside the grid's cut-off seen from the point.
    for (const [box, distM] of [[{}, 2], [{ grid: true, gridDeg: 40 as const }, 2], [{ grid: true, gridDeg: 40 as const, spillControl: 0.5 }, 2], [{ grid: true, gridDeg: 20 as const }, 6]] as const) {
      const e = face(box)
      const p = { x: 0, y: 2 - distM, z: 0 }
      expect(stops(rendered(e, true, p), rendered(e, false, p)), `${JSON.stringify(box)} at ${distM} m`).toBeLessThan(0.05)
      expect(stops(rendered(e, true, p), meterAt(e, p)), `${JSON.stringify(box)} at ${distM} m`).toBeLessThan(0.05)
    }
  })

  it.each([1, 0.5])('on the axis and 10° off it, 0.5 m to 6 m below 20°–50° grids at spill control %f: within 0.1 stop of the meter (the spot at the apex)', (spillControl) => {
    for (const gridDeg of [20, 30, 40, 50] as const) {
      const e = face({ grid: true, gridDeg, spillControl })
      for (const distM of [0.5, 1, 1.5, 2, 3, 4, 6])
        for (const deg of [0, 10]) {
          const p = at(deg, 'x', distM)
          expect(stops(rendered(e, true, p), meterAt(e, p)), `${gridDeg}° grid, ${distM} m, ${deg}°`).toBeLessThan(0.1)
        }
    }
  })

  it.each<[string, Partial<Softbox>]>([
    ['a strip (30 × 120 cm) with a 30° grid', { ...softboxDefaultsFor('strip'), grid: true, gridDeg: 30 }],
    ['a square (90 × 90 cm) with a 20° grid', { ...softboxDefaultsFor('square'), grid: true, gridDeg: 20 }],
    ['a large octagon (120 cm) with a 40° grid at half spill', { ...softboxDefaultsFor('octagon'), grid: true, gridDeg: 40, spillControl: 0.5 }],
  ])('%s, casting: within 0.1 stop of the meter on the axis and 10° off it, 0.5 m to 6 m', (_, box) => {
    const e = face(box)
    for (const distM of [0.5, 1, 1.5, 2, 3, 4, 6])
      for (const [deg, dir] of [[0, 'x'], [10, 'x'], [10, 'z']] as const) {
        const p = at(deg, dir, distM)
        expect(stops(rendered(e, true, p), meterAt(e, p)), `${distM} m, ${deg}° along ${dir}`).toBeLessThan(0.1)
      }
  })

  it('a bare parabolic (narrowed beam), casting, up close and further: within 0.1 stop of the meter on its axis and 10° off it', () => {
    const e = face({ ...softboxDefaultsFor('parabolic'), frontDiffusion: false })
    for (const distM of [0.5, 1, 1.5, 2, 3, 4, 6])
      for (const deg of [0, 10]) {
        const p = at(deg, 'x', distM)
        expect(stops(rendered(e, true, p), meterAt(e, p)), `${distM} m, ${deg}°`).toBeLessThan(0.1)
      }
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

describe('spot face planes (ruling R18: the uniform array, in the renderer’s order of spot lights)', () => {
  const NONE = [0, 0, 0, 1]
  function spotAt(position: [number, number, number], aim: [number, number, number], casts = false): THREE.SpotLight {
    const l = new THREE.SpotLight()
    l.position.set(...position)
    l.castShadow = casts
    l.add(l.target)
    l.target.position.set(...aim)
    return l
  }

  it("orders spots as the renderer does: depth first in scene order, hidden ones and other layers out, then casting and mapped first (a stable sort)", () => {
    const scene = new THREE.Scene()
    const camera = new THREE.PerspectiveCamera()
    const a = spotAt([0, 0, 0], [0, 0, -1])
    const b = spotAt([1, 0, 0], [0, 0, -1], true)
    const c = spotAt([2, 0, 0], [0, 0, -1])
    const d = spotAt([3, 0, 0], [0, 0, -1], true)
    const mapped = spotAt([4, 0, 0], [0, 0, -1])
    mapped.map = new THREE.Texture()
    const hidden = spotAt([5, 0, 0], [0, 0, -1], true)
    const off = new THREE.Group()
    off.visible = false
    off.add(hidden)
    const otherLayer = spotAt([6, 0, 0], [0, 0, -1], true)
    otherLayer.layers.set(3)
    scene.add(a, new THREE.Group().add(b, new THREE.PointLight(), c), off, otherLayer, mapped, d, new THREE.RectAreaLight())
    expect(spotLightsInRenderOrder(scene, camera)).toEqual([b, d, mapped, a, c])
  })

  it('fills the plane of each registered spot at its index in view space; the others are (0, 0, 0, 1), a factor of exactly 1', () => {
    const scene = new THREE.Scene()
    const camera = new THREE.PerspectiveCamera()
    camera.position.set(0, 1, 5)
    camera.lookAt(0, 0, 0)
    // Two proxies shining down from 2 m, their faces 0.5 m and 1 cm ahead of them; a plain spot and a hidden registered one.
    const plain = spotAt([3, 2, 0], [0, -1, 0])
    const near = spotAt([0, 2, 0], [0, -1, 0], true)
    const far = spotAt([-2, 2, 0], [0, -1, 0])
    const hidden = spotAt([5, 2, 0], [0, -1, 0], true)
    hidden.visible = false
    scene.add(plain, far, hidden, near)
    setSpotFacePlane(near, 0.5)
    setSpotFacePlane(far, 0.01)
    setSpotFacePlane(hidden, 0.5)
    scene.updateMatrixWorld()
    camera.updateMatrixWorld()
    // Render order: near (casting) first, then plain and far in scene order.
    expect(spotLightsInRenderOrder(scene, camera)).toEqual([near, plain, far])
    updateAreaLightMasks(scene, camera)
    const v = spotFacePlaneValues()
    const side = (i: number, world: [number, number, number]) => {
      const p = new THREE.Vector3(...world).applyMatrix4(camera.matrixWorldInverse)
      return v[i * 4]! * p.x + v[i * 4 + 1]! * p.y + v[i * 4 + 2]! * p.z + v[i * 4 + 3]!
    }
    // near's face is at y = 1.5: below it lit (positive, the distance in metres), above it (behind the face, toward the apex) not.
    expect(side(0, [0, 0, 0])).toBeCloseTo(1.5, 5)
    expect(side(0, [0.3, 1.6, 0.2])).toBeCloseTo(-0.1, 5)
    expect(side(0, [0, 1.5, 0])).toBeCloseTo(0, 5)
    expect([...v.slice(4, 8)]).toEqual(NONE)
    expect(side(2, [-2, 1.98, 0])).toBeCloseTo(0.01, 5)
    expect(side(2, [-2, 1.995, 0])).toBeLessThan(0)
    expect([...v.slice(12, 16)]).toEqual(NONE)
    // Taken off, a spot is lit everywhere again.
    setSpotFacePlane(near, null)
    setSpotFacePlane(far, null)
    setSpotFacePlane(hidden, null)
    updateAreaLightMasks(scene, camera)
    expect([...v.slice(0, 12)]).toEqual([...NONE, ...NONE, ...NONE])
  })
})
