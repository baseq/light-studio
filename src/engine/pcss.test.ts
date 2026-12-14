import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { installAreaLightMask } from './areaLightMask'
import { installPcss, MAX_SHADOW_SOURCES, PCSS_REFINE_STEPS, setPcssQuality, setShadowSource, shadowSourceValues, updateShadowSources } from './pcss'

describe('the patched shadow chunks', () => {
  it('installs once: each spot shadow is drawn by getSpotShadowSoft, which keeps three.js PCF for a light without a source', () => {
    installPcss()
    installPcss() // once: a second call changes nothing
    const pars = THREE.ShaderChunk.shadowmap_pars_fragment
    const begin = THREE.ShaderChunk.lights_fragment_begin
    expect(pars.match(/float getSpotShadowSoft\(/g)).toHaveLength(2) // the PCF one and the fallback for other map types
    expect(pars).toContain('uniform vec4 spotShadowSource[ NUM_SPOT_LIGHT_SHADOWS ];')
    expect(pars).toContain(`pass <= ${PCSS_REFINE_STEPS}`)
    // The penumbra's inversion, transcribed from penumbra.ts (blockerDistanceForPenumbra).
    expect(pars).toContain('float dB = dRf / ( 1.0 + w / sourceSize );')
    expect(pars).toContain('if ( tanBeam > 0.0 ) dB = min( dB, dRf - w / ( 2.0 * tanBeam ) );')
    expect(begin.match(/getSpotShadowSoft\(/g)).toHaveLength(1)
    expect(begin).not.toContain('? getShadow( spotShadowMap[ i ]')
    // Its sun, directional and point shadows are three.js's.
    expect(begin).toContain('getSunShadow( sunShadowMap[ i ]')
    expect(begin).toContain('getShadow( directionalShadowMap[ i ]')
  })

  it("is independent of the area light mask's patch of the same chunk, in either order", () => {
    installAreaLightMask()
    installPcss()
    const begin = THREE.ShaderChunk.lights_fragment_begin
    expect(begin).toContain('rectAreaLight.color *= rectAreaMasks[ i ];')
    expect(begin).toContain('spotFacePlanes[ i ]')
    expect(begin).toContain('getSpotShadowSoft(')
  })

  it('every lit material shares one set of arrays, cloned by reference (the GLSL itself is compiled by the browser: e2e/softbox.spec.ts)', () => {
    installPcss()
    for (const lib of [THREE.ShaderLib.standard, THREE.ShaderLib.physical, THREE.ShaderLib.lambert]) {
      const u = THREE.UniformsUtils.clone(lib.uniforms)
      expect(u.spotShadowSource!.value).toBe(shadowSourceValues().source)
      expect(u.spotShadowShape!.value).toBe(shadowSourceValues().shape)
      expect(u.pcssQuality!.value).toBe(shadowSourceValues().quality)
    }
  })
})

describe('the shadow sources (the uniform arrays, in the renderer’s order of spot lights)', () => {
  const spot = (casts: boolean, angle = Math.PI / 4, focus = 1) => {
    const l = new THREE.SpotLight()
    l.castShadow = casts
    l.angle = angle
    l.shadow.focus = focus
    l.shadow.camera.near = 0.5
    l.shadow.camera.far = 20
    return l
  }

  it('fills each casting spot with a source at its shadow index; the rest have none (size 0: three.js PCF)', () => {
    const scene = new THREE.Scene()
    const camera = new THREE.PerspectiveCamera()
    const bare = spot(false)
    const plainCaster = spot(true)
    const boxProxy = spot(true, Math.PI / 2, 2 / 3) // a diffused box's proxy: 180°, its shadow field held to 120°
    const frameSpot = spot(true, Math.PI / 3)
    scene.add(bare, plainCaster, boxProxy, frameSpot)
    setShadowSource(boxProxy, 1.2, 0.01)
    setShadowSource(frameSpot, 3.66, 1.06, (24 * Math.PI) / 180)
    setShadowSource(bare, 0.5, 0) // not casting: no shadow index, never filled
    updateShadowSources(scene, camera)
    const { source, shape } = shadowSourceValues()
    // Order: the casting spots in scene order (plainCaster, boxProxy, frameSpot), then the bare one.
    expect(Array.from(source.slice(0, 4))).toEqual([0, 0, 1, 2])
    expect(Array.from(source.slice(4, 8))).toEqual([Math.fround(1.2), Math.fround(0.01), 0.5, 20])
    expect(shape[4]).toBeCloseTo(Math.tan(Math.PI / 3), 5) // tan of half the 120° field
    expect(shape[5]).toBe(0) // a beam that is not narrowed
    expect(Array.from(source.slice(8, 12))).toEqual([Math.fround(3.66), Math.fround(1.06), 0.5, 20])
    expect(shape[8]).toBeCloseTo(Math.tan(Math.PI / 3), 5)
    expect(shape[9]).toBeCloseTo(Math.tan((24 * Math.PI) / 180), 5)
    expect(Array.from(source.slice(12, 16))).toEqual([0, 0, 1, 2])

    // Removed: none again.
    setShadowSource(boxProxy, null, 0)
    setShadowSource(frameSpot, null, 0)
    updateShadowSources(scene, camera)
    expect(Array.from(source.slice(0, 16))).toEqual([0, 0, 1, 2, 0, 0, 1, 2, 0, 0, 1, 2, 0, 0, 1, 2])
    expect(MAX_SHADOW_SOURCES).toBeGreaterThanOrEqual(8)
  })

  it("the tier's samples and limit", () => {
    setPcssQuality({ blockerSamples: 12, filterSamples: 24, maxPenumbraTexels: 32 })
    expect(Array.from(shadowSourceValues().quality)).toEqual([12, 24, 32, 0])
  })
})
