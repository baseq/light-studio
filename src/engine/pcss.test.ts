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
    // The penumbra's inversion along a search point's direction, transcribed from penumbra.ts (blockerDistanceForPenumbraAlong): the
    // face's ellipse of its two sides, held to a narrowed beam's patch.
    expect(pars).toContain('float qAlong = relevantPerUnit * length( vec2( axial.x / sizeW, axial.y / sizeH ) );')
    expect(pars).toContain('float dB = dRf / ( 1.0 + max( q, qAlong ) );')
    expect(pars).toContain('if ( tanBeam > 0.0 ) dB = min( dB, dRf - relevantPerUnit * length( axial ) / ( 2.0 * tanBeam ) );')
    // Per axis: the search and the filter cover an ellipse, each axis as wide as its own penumbra, turned to the face's width axis in the map.
    expect(pars).toContain('vec2 axisW = vec2( cos( shape.w ), sin( shape.w ) );')
    expect(pars).toContain('vec2 axisH = vec2( - axisW.y, axisW.x );')
    expect(pars).toContain('vec2 axial = vec2( cos( a ), sin( a ) ) * r * kMaxAxes;')
    expect(pars).toContain('vec2 offset = axial.x * axisW + axial.y * axisH;')
    expect(pars).toContain('vec2 disc = vogelDiskSample( k, filters, phi ) * radii;')
    // Each axis's filter radius is its penumbra at the median blocker (penumbra.ts penumbraWidthsM: effectiveSourceSizeM per axis).
    expect(pars).toContain('vec2 sizes = tanBeam > 0.0 ? min( vec2( sizeW, sizeH ), vec2( 2.0 * dBMedian * tanBeam ) ) : vec2( sizeW, sizeH );')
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

  it('fills each casting spot with its source at its shadow index, per axis; the rest have none (size 0: three.js PCF)', () => {
    const scene = new THREE.Scene()
    const camera = new THREE.PerspectiveCamera()
    const bare = spot(false)
    const plainCaster = spot(true)
    const boxProxy = spot(true, Math.PI / 2, 2 / 3) // a diffused box's proxy: 180°, its shadow field held to 120°
    const frameSpot = spot(true, Math.PI / 3)
    scene.add(bare, plainCaster, boxProxy, frameSpot)
    for (const l of [bare, plainCaster, boxProxy, frameSpot]) l.position.set(0, 0, 5) // aimed down -Z, at the target at the origin
    setShadowSource(boxProxy, { widthM: 0.3, heightM: 1.2, faceOffsetM: 0.01 })
    setShadowSource(frameSpot, { widthM: 3.66, heightM: 1.22, faceOffsetM: 1.06, beamHalfRad: (24 * Math.PI) / 180 })
    setShadowSource(bare, { widthM: 0.5, heightM: 0.5, faceOffsetM: 0 }) // not casting: no shadow index, never filled
    scene.updateMatrixWorld()
    updateShadowSources(scene, camera)
    const { source, shape } = shadowSourceValues()
    // Order: the casting spots in scene order (plainCaster, boxProxy, frameSpot), then the bare one.
    expect(Array.from(source.slice(0, 4))).toEqual([0, 0, 1, 2])
    // (width, face offset, near, far) and (tan(field / 2), tan(beam) or 0, height, the width axis's angle in the map).
    expect(Array.from(source.slice(4, 8))).toEqual([Math.fround(0.3), Math.fround(0.01), 0.5, 20])
    expect(shape[4]).toBeCloseTo(Math.tan(Math.PI / 3), 5) // tan of half the 120° field
    expect(shape[5]).toBe(0) // a beam that is not narrowed
    expect(shape[6]).toBeCloseTo(1.2, 6)
    expect(shape[7]).toBeCloseTo(0, 6) // the spot's +X (the face's width axis) is the map's u
    expect(Array.from(source.slice(8, 12))).toEqual([Math.fround(3.66), Math.fround(1.06), 0.5, 20])
    expect(shape[8]).toBeCloseTo(Math.tan(Math.PI / 3), 5)
    expect(shape[9]).toBeCloseTo(Math.tan((24 * Math.PI) / 180), 5)
    expect(shape[10]).toBeCloseTo(1.22, 6)
    expect(Array.from(source.slice(12, 16))).toEqual([0, 0, 1, 2])

    // A rolled face: the spot turned about its axis turns its width axis in the map by as much, recomputed at the next render.
    boxProxy.rotation.z = 0.6
    frameSpot.rotation.z = -1.1
    scene.updateMatrixWorld()
    updateShadowSources(scene, camera)
    expect(shape[7]).toBeCloseTo(0.6, 6)
    expect(shape[11]).toBeCloseTo(-1.1, 6)

    // Removed: none again.
    setShadowSource(boxProxy, null)
    setShadowSource(frameSpot, null)
    updateShadowSources(scene, camera)
    expect(Array.from(source.slice(0, 16))).toEqual([0, 0, 1, 2, 0, 0, 1, 2, 0, 0, 1, 2, 0, 0, 1, 2])
    expect(MAX_SHADOW_SOURCES).toBeGreaterThanOrEqual(8)
  })

  it("the tier's samples and limit", () => {
    setPcssQuality({ blockerSamples: 12, filterSamples: 24, maxPenumbraTexels: 32 })
    expect(Array.from(shadowSourceValues().quality)).toEqual([12, 24, 32, 0])
  })
})
