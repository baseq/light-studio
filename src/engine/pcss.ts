import * as THREE from 'three'
import type { PcssQuality } from '../core/view/quality'
import { spotLightsInRenderOrder } from './areaLightMask'

// Soft shadows sized by the source: PCSS, percentage-closer soft shadows (design: docs/superpowers/specs/2026-12-11-light-modifiers-softbox-
// design.md, "Simulation" 5 and "Rendering"). A soft box's and a diffusion frame's shadow is cast by a hidden spot behind the face
// (softboxProxy.ts, bounce.ts `withFrameShadows`), so three.js would draw it as a point light's, sharp, or blurred by a fixed filter. A spot
// registered here with a source size (`setShadowSource`) gets the penumbra of its face instead:
//
//   penumbra = sourceSize × (dReceiver − dBlocker) / dBlocker          (src/core/light/penumbra.ts, `penumbraWidth`)
//
// both distances from the face's plane along the light's axis (the spot may stand metres behind the face, at a narrowed beam's virtual
// apex: R16), and with a narrowed beam (a grid that cuts, a bare parabolic) the source is only the patch of the face whose light reaches the
// blocker, min(face, 2 · dBlocker · tan(beam half-angle)) (`effectiveSourceSizeM`). Wide where the blocker is far from the receiver, sharp
// where they touch, wider for a larger or closer face.
//
// The shadow map is three.js's PCF one: a depth texture read only through comparisons (sampler2DShadow), so a blocker's depth cannot be read
// back as classic PCSS reads it. The search asks comparisons instead, which suffice:
//
// - A blocker in the map at an offset δ from the receiver (in map units) matters to it only if its own penumbra reaches that far, that is
//   if its penumbra's radius k(blocker) ≥ δ (k is half the penumbra's width in map units: k = penumbra / (4 · dR · tan(field / 2)), dR the
//   receiver's distance from the spot: the map spans 2 · d · tan(field / 2) at distance d). The penumbra grows as the blocker nears the face,
//   so "k(blocker) ≥ x" is "the blocker is nearer than the distance whose penumbra radius is x", `blockerDistanceForPenumbra` (penumbra.ts)
//   at width 4 · dR · tan(field / 2) · x: one comparison against that depth. The search takes k ≥ δ / 2 (`PCSS_RELEVANCE`): with a few
//   points, the strict test missed the thin crescent of blockers that light the outer part of a penumbra, which then turned abruptly lit;
//   blockers at one distance (an edge) still give their own radius.
// - The receiver's own surface must not count: the reference is never beyond the receiver's plane at that offset, from the screen-space
//   slope of its distance (the receiver-plane bias), less a margin.
// - `blockerSamples` points over a disc as wide as the widest penumbra a blocker can give there (one at the shadow camera's near plane:
//   nothing nearer casts), at most the tier's `maxPenumbraTexels`, radius ∝ index² so a narrow penumbra still meets several, the receiver's
//   own point first, are tested at x = 0 (every blocker that matters to the receiver: none, and it is lit), then the median radius is
//   found by bisection: the radius x where half of those blockers have k ≥ x, 4 steps on t (x = max · t², finer near contact).
// - The shadow is the share of `filterSamples` points over a disc of that radius (at least the light's `shadow.radius` texels) that see the
//   spot past the receiver's plane, as three.js's PCF filters (its Vogel disc, rotated per pixel by its interleaved gradient noise).
//
// A spot without a source size (a bare Fresnel or monolight, a bulb's, the sun's: every other shadow) keeps three.js's PCF exactly.
//
// The patch: the shading of each spot shadow in `lights_fragment_begin` calls `getSpotShadowSoft` with the light's source (its shadow index
// is its spot index: three.js sorts shadow-casting spots first), which `shadowmap_pars_fragment` gets appended. Per-light uniforms are vec4
// arrays in the shader's order of spot lights (`spotLightsInRenderOrder`), filled before each render like the area lights' masks
// (areaLightMask.ts, which patches other lines of `lights_fragment_begin`: the two patches are independent):
// - spotShadowSource[i] = (sourceSize, faceOffset, near, far): metres; 0 size: none (PCF); near and far the shadow camera's;
// - spotShadowShape[i] = (tan(field / 2), tan(beam half-angle) or 0 for a beam that is not narrowed, 0, 0);
// - pcssQuality = (blockerSamples, filterSamples, maxPenumbraTexels, 0), the tier's (`setPcssQuality`).

/** How many times the blocker search refines the median penumbra radius (after its first pass): 1/16 of the largest radius in t. */
export const PCSS_REFINE_STEPS = 4

/** A blocker counts in the search when its penumbra's radius reaches this share of its offset from the receiver (see above). */
export const PCSS_RELEVANCE = 0.5

/** The most spot shadows a scene can give a source: the uniform arrays are this long, shared by every material. */
export const MAX_SHADOW_SOURCES = 16

const SOURCE_NONE = [0, 0, 1, 2]
const SHAPE_NONE = [1, 0, 0, 0]
const sourceValues = new Float32Array(MAX_SHADOW_SOURCES * 4)
const shapeValues = new Float32Array(MAX_SHADOW_SOURCES * 4)
for (let i = 0; i < MAX_SHADOW_SOURCES; i++) {
  sourceValues.set(SOURCE_NONE, i * 4)
  shapeValues.set(SHAPE_NONE, i * 4)
}
const qualityValues = new Float32Array([16, 32, 48, 0])

/** The uniforms' arrays (shared by every material, as areaLightMask.ts shares its: three.js keeps a typed array by reference). */
export function shadowSourceValues(): { source: Float32Array; shape: Float32Array; quality: Float32Array } {
  return { source: sourceValues, shape: shapeValues, quality: qualityValues }
}

/** Sets the tier's sample counts and penumbra limit (QUALITY_TIERS[tier].pcss), used from the next render on. */
export function setPcssQuality(q: PcssQuality): void {
  qualityValues.set([Math.max(1, Math.round(q.blockerSamples)), Math.max(1, Math.round(q.filterSamples)), Math.max(1, q.maxPenumbraTexels), 0])
}

/** The GLSL appended to `shadowmap_pars_fragment` (see above). */
const PCSS_PARS = /* glsl */ `
#if defined( USE_SHADOWMAP ) && NUM_SPOT_LIGHT_SHADOWS > 0

	uniform vec4 spotShadowSource[ NUM_SPOT_LIGHT_SHADOWS ];
	uniform vec4 spotShadowShape[ NUM_SPOT_LIGHT_SHADOWS ];
	uniform vec4 pcssQuality;

	// A shadow map's depth (after the perspective divide) as a distance from the spot along its axis, and back, for its camera's near and far.
	float pcssDistance( const in float depth, const in float near, const in float far ) {
		#ifdef USE_REVERSED_DEPTH_BUFFER
			float z = 1.0 - depth;
		#else
			float z = depth;
		#endif
		return near * far / ( far - z * ( far - near ) );
	}

	float pcssDepth( const in float distance, const in float near, const in float far ) {
		float z = far * ( distance - near ) / ( max( distance, 1e-6 ) * ( far - near ) );
		#ifdef USE_REVERSED_DEPTH_BUFFER
			return 1.0 - z;
		#else
			return z;
		#endif
	}

	// The slope of the receiver's distance from the spot across the shadow map (metres per map unit), from its screen-space derivatives: the
	// receiver's plane, so the filter's points compare against it, not against the receiver's own depth. Called where every pixel of a quad
	// calls it (the derivatives need that); (0, 0) for a light without a source.
	vec2 spotShadowSlope( const in vec4 shadowCoord, const in vec4 source ) {
		if ( source.x <= 0.0 ) return vec2( 0.0 );
		vec3 c = shadowCoord.xyz / shadowCoord.w;
		float d = pcssDistance( c.z, source.z, source.w );
		vec2 sx = dFdx( c.xy );
		vec2 sy = dFdy( c.xy );
		float dx = dFdx( d );
		float dy = dFdy( d );
		float det = sx.x * sy.y - sx.y * sy.x;
		if ( abs( det ) < 1e-14 ) return vec2( 0.0 );
		// g · sx = dx and g · sy = dy, for the slope g.
		return vec2( dx * sy.y - dy * sx.y, dy * sx.x - dx * sy.x ) / det;
	}

	#if defined( SHADOWMAP_TYPE_PCF )

		// The comparison three.js's PCF makes, at map point uv against distance d from the spot (its bias applied the same way): 1 when
		// nothing nearer than d is in the map there, 0 when something is (bilinear between texels).
		float pcssLit( sampler2DShadow shadowMap, const in vec2 uv, const in float d, const in float near, const in float far, const in float shadowBias ) {
			float z = pcssDepth( d, near, far );
			#ifdef USE_REVERSED_DEPTH_BUFFER
				z -= shadowBias;
			#else
				z += shadowBias;
			#endif
			return textureLod( shadowMap, vec3( uv, z ), 0.0 );
		}

		float getSpotShadowSoft( sampler2DShadow shadowMap, vec2 shadowMapSize, float shadowIntensity, float shadowBias, float shadowRadius, vec4 shadowCoord, vec2 slope, vec4 source, vec4 shape ) {
			if ( source.x <= 0.0 ) return getShadow( shadowMap, shadowMapSize, shadowIntensity, shadowBias, shadowRadius, shadowCoord );
			vec3 c = shadowCoord.xyz / shadowCoord.w;
			bool inFrustum = c.x >= 0.0 && c.x <= 1.0 && c.y >= 0.0 && c.y <= 1.0;
			if ( ! inFrustum || c.z > 1.0 ) return 1.0;
			float near = source.z;
			float far = source.w;
			float faceOffset = source.y;
			float dR = pcssDistance( c.z, near, far );
			// The receiver's distance from the face. At (or behind) the face, nothing can stand between: three.js's PCF.
			float dRf = dR - faceOffset;
			if ( dRf <= 1e-3 ) return getShadow( shadowMap, shadowMapSize, shadowIntensity, shadowBias, shadowRadius, shadowCoord );
			float sourceSize = source.x;
			float tanBeam = shape.y;
			// A penumbra radius x (map units) is a penumbra 4 · dR · tan(field / 2) · x wide at the receiver.
			float widthPerUnit = 4.0 * dR * shape.x;
			// The search reaches as far as the widest penumbra a blocker can give here: one at the shadow camera's near plane (nothing nearer
			// casts), held to the tier's limit.
			float dBNear = max( near - faceOffset, 1e-3 );
			float nearSize = tanBeam > 0.0 ? min( sourceSize, 2.0 * dBNear * tanBeam ) : sourceSize;
			float kMax = min( pcssQuality.z / shadowMapSize.x, nearSize * max( dRf - dBNear, 0.0 ) / dBNear / widthPerUnit );
			kMax = max( kMax, 1.0 / shadowMapSize.x );
			float kMin = max( shadowRadius, 0.5 ) / shadowMapSize.x;
			int blockers = int( pcssQuality.x );
			int filters = int( pcssQuality.y );
			float phi = interleavedGradientNoise( gl_FragCoord.xy ) * PI2;
			// The receiver's plane may move at most half its distance from the face over the search, and a margin keeps its own surface out.
			float reach = 0.5 * dRf;
			float margin = 0.002 * dR;
			const float goldenAngle = 2.399963229728653;

			// Count the blockers that matter at penumbra radius x: at each search point, something nearer than both the distance whose penumbra
			// radius is the larger of x and the point's offset × PCSS_RELEVANCE (penumbra.ts, blockerDistanceForPenumbra, from the face) and the
			// receiver's plane.
			float total = 0.0;
			float lo = 0.0;
			float hi = 1.0;
			for ( int pass = 0; pass <= ${PCSS_REFINE_STEPS}; pass ++ ) {
				float t = pass == 0 ? 0.0 : 0.5 * ( lo + hi );
				float x = kMax * t * t;
				float count = 0.0;
				for ( int k = 0; k < blockers; k ++ ) {
					// The receiver's own point first, then outward, denser near it (radius ∝ index²): a penumbra a few texels wide must still meet
					// several points, and contact decides there.
					float u = float( k ) / float( blockers );
					float r = kMax * u * u;
					float a = float( k ) * goldenAngle + phi;
					vec2 offset = vec2( cos( a ), sin( a ) ) * r;
					float w = widthPerUnit * max( x, ${PCSS_RELEVANCE.toFixed(3)} * r );
					float dB = dRf / ( 1.0 + w / sourceSize );
					if ( tanBeam > 0.0 ) dB = min( dB, dRf - w / ( 2.0 * tanBeam ) );
					float plane = dRf + clamp( dot( slope, offset ), - reach, reach );
					float d = min( dB, plane - margin - 0.1 * abs( plane - dRf ) );
					if ( d > 0.0 ) count += 1.0 - pcssLit( shadowMap, c.xy + offset, d + faceOffset, near, far, shadowBias );
				}
				if ( pass == 0 ) {
					total = count;
					// Nothing that matters to the receiver: it is lit.
					if ( total <= 1e-3 ) return 1.0;
				} else if ( count >= 0.5 * total ) {
					lo = t;
				} else {
					hi = t;
				}
			}
			float tk = 0.5 * ( lo + hi );
			float radius = clamp( kMax * tk * tk, kMin, kMax );

			// Filter over the penumbra: the share of the disc's points that see the spot past the receiver's plane.
			float lit = 0.0;
			for ( int k = 0; k < filters; k ++ ) {
				vec2 offset = vogelDiskSample( k, filters, phi ) * radius;
				float plane = dRf + clamp( dot( slope, offset ), - reach, reach );
				lit += pcssLit( shadowMap, c.xy + offset, plane - margin - 0.1 * abs( plane - dRf ) + faceOffset, near, far, shadowBias );
			}
			return mix( 1.0, lit / float( filters ), shadowIntensity );
		}

	#else

		float getSpotShadowSoft( sampler2D shadowMap, vec2 shadowMapSize, float shadowIntensity, float shadowBias, float shadowRadius, vec4 shadowCoord, vec2 slope, vec4 source, vec4 shape ) {
			return getShadow( shadowMap, shadowMapSize, shadowIntensity, shadowBias, shadowRadius, shadowCoord );
		}

	#endif

#endif
`

/** three.js's spot shadow line in `lights_fragment_begin`, and what replaces it (in a block: three.js copies the loop body per light). */
const SPOT_SHADOW_CALL =
  'directLight.color *= ( directLight.visible && receiveShadow ) ? getShadow( spotShadowMap[ i ], spotLightShadow.shadowMapSize, spotLightShadow.shadowIntensity, spotLightShadow.shadowBias, spotLightShadow.shadowRadius, vSpotLightCoord[ i ] ) : 1.0;'
const SOFT_SPOT_SHADOW_CALL = `{
\t\tvec2 spotSlope = spotShadowSlope( vSpotLightCoord[ i ], spotShadowSource[ i ] );
\t\tdirectLight.color *= ( directLight.visible && receiveShadow ) ? getSpotShadowSoft( spotShadowMap[ i ], spotLightShadow.shadowMapSize, spotLightShadow.shadowIntensity, spotLightShadow.shadowBias, spotLightShadow.shadowRadius, vSpotLightCoord[ i ], spotSlope, spotShadowSource[ i ], spotShadowShape[ i ] ) : 1.0;
\t\t}`
/** What the appended code uses from three.js's chunk: its PCF filter, its sampling helpers and its spot shadow uniforms. */
const PARS_NEEDS = [
  'float getShadow( sampler2DShadow shadowMap, vec2 shadowMapSize, float shadowIntensity, float shadowBias, float shadowRadius, vec4 shadowCoord )',
  'float interleavedGradientNoise( vec2 position )',
  'vec2 vogelDiskSample( int sampleIndex, int samplesCount, float phi )',
  'uniform SpotLightShadow spotLightShadows[ NUM_SPOT_LIGHT_SHADOWS ];',
]

let installed = false

/**
 * Patches three.js's shaders once (before the first material using spot shadows is compiled; the shadow fitter does it): each spot
 * shadow with a source (`setShadowSource`) is drawn by PCSS, every other as three.js draws it. Throws if three.js's chunks changed so the
 * patch cannot apply.
 */
export function installPcss(): void {
  if (installed) return
  const chunks = THREE.ShaderChunk as unknown as Record<string, string>
  const pars = chunks.shadowmap_pars_fragment!
  const begin = chunks.lights_fragment_begin!
  if (PARS_NEEDS.some((n) => !pars.includes(n)) || begin.split(SPOT_SHADOW_CALL).length !== 2)
    throw new Error('three.js shadowmap_pars_fragment or lights_fragment_begin changed: soft shadows (PCSS) cannot be applied')
  installed = true
  chunks.shadowmap_pars_fragment = pars + PCSS_PARS
  chunks.lights_fragment_begin = begin.replace(SPOT_SHADOW_CALL, SOFT_SPOT_SHADOW_CALL)
  for (const lib of [THREE.ShaderLib.standard, THREE.ShaderLib.physical, THREE.ShaderLib.lambert, THREE.ShaderLib.phong, THREE.ShaderLib.toon]) {
    if (!lib) continue
    lib.uniforms.spotShadowSource = { value: sourceValues }
    lib.uniforms.spotShadowShape = { value: shapeValues }
    lib.uniforms.pcssQuality = { value: qualityValues }
  }
}

type Source = { sizeM: number; faceOffsetM: number; tanBeam: number }
const sources = new WeakMap<THREE.SpotLight, Source>()
/** Spots with a source now (a weak map cannot be counted): while there are none, the arrays are not refilled. */
const sourced = new Set<THREE.SpotLight>()

/**
 * Gives a spot's shadow a source: a face `sourceSizeM` across (null: none, three.js's PCF), `faceOffsetM` ahead of the spot along its axis
 * (penumbrae are measured from there), with a beam of half-angle `beamHalfRad` (π/2: not narrowed; less: a grid's cut-off or a bare
 * parabolic's beam, which narrows the part of the face a blocker sees: penumbra.ts `effectiveSourceSizeM`). Used from the next render on.
 */
export function setShadowSource(light: THREE.SpotLight, sourceSizeM: number | null, faceOffsetM: number, beamHalfRad = Math.PI / 2): void {
  if (sourceSizeM === null || !(sourceSizeM > 0)) {
    sources.delete(light)
    sourced.delete(light)
    return
  }
  const tanBeam = beamHalfRad < Math.PI / 2 ? Math.tan(Math.max(1e-3, beamHalfRad)) : 0
  sources.set(light, { sizeM: sourceSizeM, faceOffsetM: Math.max(0, faceOffsetM) || 0, tanBeam })
  sourced.add(light)
}

/** How many entries the last fill wrote (the rest are none). */
let filled = 0

/**
 * Fills the per-light uniforms for a render of `scene` with `camera`: each shadow-casting spot, in the shader's order, with its source and
 * its shadow camera's near, far and field (as three.js sets the field when it draws the map: twice the spot's half-angle times `focus`).
 */
export function updateShadowSources(scene: THREE.Object3D, camera: THREE.Camera): void {
  for (let i = 0; i < filled; i++) {
    sourceValues.set(SOURCE_NONE, i * 4)
    shapeValues.set(SHAPE_NONE, i * 4)
  }
  filled = 0
  if (sourced.size === 0) return
  const lights = spotLightsInRenderOrder(scene, camera)
  const n = Math.min(lights.length, MAX_SHADOW_SOURCES)
  for (let i = 0; i < n; i++) {
    const light = lights[i]!
    // Shadow-casting spots come first: past them, no spot has a shadow index.
    if (!light.castShadow) break
    const s = sources.get(light)
    if (!s) continue
    const cam = light.shadow.camera
    sourceValues.set([s.sizeM, s.faceOffsetM, cam.near, cam.far], i * 4)
    shapeValues.set([Math.tan(Math.min(light.angle * light.shadow.focus, Math.PI / 2 - 1e-3)), s.tanBeam, 0, 0], i * 4)
    filled = i + 1
  }
}

const attached = new WeakSet<THREE.Scene>()

/** Makes every render of `scene` fill the shadow sources first (once per scene; an `onBeforeRender` already set is still called). */
export function attachPcss(scene: THREE.Scene): void {
  if (attached.has(scene)) return
  attached.add(scene)
  const before = scene.onBeforeRender.bind(scene)
  scene.onBeforeRender = (renderer, s, camera, ...rest) => {
    before(renderer, s, camera, ...rest)
    updateShadowSources(s, camera)
  }
}
