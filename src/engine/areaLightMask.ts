import * as THREE from 'three'
import { GRID_EDGE_DEG, softboxBeamExponent, softboxGridCuts, softboxGridCutoffRad, type Softbox } from '../core/light/modifiers/softbox'
import type { Vec3 } from '../core/schema/types'

// A soft box's angular profile in the renderer (design: docs/superpowers/specs/2026-12-11-light-modifiers-softbox-design.md, "Rendering",
// angular mask). three.js shades a rect area light as a Lambertian face (LTC). A soft box's face is not Lambertian: its grid cuts what leaves
// it past the grid's angle, and a bare parabolic narrows it (`softboxProfile`: cosⁿθ × (1 − spill + spill·edge(θ)), edge 1 inside the
// cut-off, 0 beyond it, smoothstep across the soft edge). The meter integrates the face cell by cell, weighting each cell by the profile
// toward the receiver (emitter.ts, `areaIlluminanceAt`):
//
//   E = L₀ ∫ profile(cosE)·cosR / r² dA        (a Lambertian face: profile = cosE)
//
// cosE measured at the face from its normal to the direction toward the point, cosR at the point from its normal (clamped at 0), r the
// distance. The shader multiplies three.js's result by the share of the Lambertian face's light that the profile leaves, the same integral
// over the Lambertian one, evaluated in two parts:
//
//   mask = (1 − spill)·base + spill·inside·share
//
// - base = Σ cosEⁿ·cosR/r² ÷ Σ cosE·cosR/r² over MASK_SAMPLES × MASK_SAMPLES points at the centres of equal cells of the face (1 for n = 1:
//   not sampled). The part of the profile that is the same everywhere: the spill the grid lets through.
// - inside = Σ cosEⁿ·edge(cosE)·cosR/r² ÷ Σ cosE·cosR/r² over MASK_SAMPLES × MASK_SAMPLES points of the part of the face the grid can let
//   light through toward the point: the face clipped to the square about the foot of the point (its projection on the face's plane) of
//   half-side dist·tan(outer cut-off). Every point of the face outside that square sees the point beyond the cut-off (the lit part of the
//   face is a disc about the foot), so edge = 0 there and nothing is lost. Sampling only there finds a small lit disc (a tight grid close
//   to the subject: at 0.5 m a 20° grid lights it from a disc 25 cm wide) that a fixed grid of samples over the whole face would step over.
// - share = that square's Lambertian light over the whole face's, both exact (the polygon form factor, `formFactor`, of each polygon
//   clipped to the point's horizon first, as three.js's LTC clips: a receiver whose horizon runs through the face, such as the vertical
//   side of a bottle under a close overhead box, sees only the part above it), clamped to 0–1.
// Each ratio is taken between sums over the same samples, so their sampling errors (the 1/r² over a cell up close) cancel, as in the
// controller's ruling R7's form (Σ profile·cosR/r² ÷ Σ cosE·cosR/r²); the clipping keeps it accurate where a fixed grid is not (see
// MASK_SAMPLES). three.js keeps the exact near field, the horizon and the glossy highlight; the mask scales its whole result (diffuse and
// specular).
//
// `maskAt` is that formula in TypeScript, and the GLSL below is a line-by-line transcription of it; the unit tests check `maskAt` against
// the meter. Each rect light's mask is a vec4 uniform `rectAreaMask[i] = (cosCut, cosEdge, spill, exponent)`:
// - cosCut: cosine of the grid's rated half-angle (gridDeg / 2), the centre of its soft edge; cosEdge: cosine of half the edge's width
//   (GRID_EDGE_DEG / 2). The edge's ends follow by the angle-sum rule: cos(cut ± edge) = cosCut·cosEdge ∓ sinCut·sinEdge, so the shader's
//   edge is exactly `softboxProfile`'s (smoothstep in cosθ between those cosines).
// - spill: the box's spill control (what the grid removes outside its cut-off); 0 when the grid cuts nothing.
// - exponent: the beam exponent n of the base profile cosⁿθ (1 unless a bare parabolic).
//
// The shadow proxy (ruling R14). A casting soft-boxed lamp also has a hidden spot (softboxProxy.ts) that carries `share` of the face's
// light, a point on the face's axis `behindM` behind it (just behind a diffused face; a narrowed beam's virtual apex, R16) with three.js's
// spot falloff, smoothstep(cosOuter, cosInner, cosθ). The area light
// carries the rest of the face's profile, what the proxy does not:
//
//   areaMask = (mask − share·proxy) / (1 − share),   proxy = A·falloff(cosθc)·cosRc / dc²  ÷  ∫ cosE·cosR / r² dA
//
// proxy is the spot's light at the point over the Lambertian face's (A the face's area; θc, Rc, dc measured from the spot), the
// denominator the clipped form factor of the whole face (Lambert: ∫ cosE·cosR / r² dA = ½·|Σ θ·n̂·N|). So proxy + area light = the face's
// profile wherever the spot does not out-shine it (a spot just behind a diffused face is a point: up close on the axis it over-reads a large
// face, and the area mask is then held at 0; a narrowed beam's spot at its apex stays under the face's light: docs/known-limitations.md). Beyond a grid's cut-off the narrowed spot gives nothing and the area mask exceeds 1: the area light carries the whole
// spill. Each light's proxy is a second vec4 uniform `rectAreaProxy[i] = (share, cosOuter, cosInner, behindM)`; (0, 0, 1, 0) without one.
//
// No mask is (-1, 1, 0, 1) with no proxy: the shader then skips everything and the factor is exactly 1. Lights not registered (the bounce
// pass's and the frames', a panel's) pass everything.

/** One rect light's mask (see above): the profile's part and its shadow proxy's (`proxyShare` 0: none). */
export type AreaLightMask = {
  cosCut: number
  cosEdge: number
  spill: number
  exponent: number
  proxyShare: number
  proxyCosOuter: number
  proxyCosInner: number
  proxyBehindM: number
}

/** No mask: the light is shaded as three.js shades it (a Lambertian face). */
export const NO_MASK: Readonly<AreaLightMask> = Object.freeze({ cosCut: -1, cosEdge: 1, spill: 0, exponent: 1, proxyShare: 0, proxyCosOuter: 0, proxyCosInner: 1, proxyBehindM: 0 })

/** Whether a mask changes nothing (the shader skips it, factor exactly 1). */
const passesAll = (m: AreaLightMask) => m.cosCut <= -1 && m.exponent <= 1 && m.proxyShare <= 0

/** The shadow proxy spot of a casting soft-boxed lamp, as `softboxProxy` gives it. */
export type ProxySpot = { share: number; coneDeg: number; penumbra: number; offsetBehindM: number }

/**
 * Samples along each side of each sampled part (see above): 5 × 5 = 25 per part, so at most 50 per fragment and masked light (25 for a grid
 * or a bare parabolic alone), none for a light without a grid or a narrowed beam (a plain casting box only pays for the proxy's term and
 * one form factor), and nothing at all for a light without a mask. Checked against the meter's 64 × 64 integral (areaLightMask.test.ts):
 * - floor receivers, for 20°–50° grids, half spill and bare parabolics on a 90 × 120 cm face, from 0.5 m to 4 m below it and up to 60° off
 *   its axis: within 10% of the meter wherever both are above 1% of on-axis (2.3% at worst, across a 40° grid's soft edge);
 * - receivers whose horizon cuts the face (vertical and tilted sides of a subject 0.3–1 m under a gridded box): within 10% (6.8% at worst).
 * 4 × 4 was enough for floor receivers (5% at worst) but not for those (up to 16% high: half the square's samples are behind the horizon).
 * A fixed 4 × 4 grid over the whole face (the first form tried) fails on the floor already: 0.5 m below a 20° grid every sample is past the
 * cut-off, so it gives 0 where the meter reads 6% of the plain face's light; and 30° off a 40° grid's axis from 2 m it was 45% low.
 */
export const MASK_SAMPLES = 5

/**
 * The mask of a light shining through `box` (null: a bare lamp or a panel), from the same constants as `softboxProfile`, with its shadow
 * proxy spot when the lamp casts (`proxy`, from `softboxProxy`; null or omitted: none). three.js's spot falloff is smoothstep between the
 * cosines of its half-angle and of the half-angle × (1 − penumbra).
 */
export function maskOf(box: Softbox | null, proxy?: ProxySpot | null): AreaLightMask {
  if (!box) return NO_MASK
  const exponent = softboxBeamExponent(box)
  const edgeRad = ((GRID_EDGE_DEG / 2) * Math.PI) / 180
  const profile = !softboxGridCuts(box)
    ? { ...NO_MASK, exponent }
    : { ...NO_MASK, cosCut: Math.cos(softboxGridCutoffRad(box) - edgeRad), cosEdge: Math.cos(edgeRad), spill: Math.min(1, Math.max(0, box.spillControl)), exponent }
  if (!proxy || !(proxy.share > 0)) return passesAll(profile) ? NO_MASK : profile
  const half = (proxy.coneDeg * Math.PI) / 360
  return { ...profile, proxyShare: Math.min(proxy.share, 0.99), proxyCosOuter: Math.cos(half), proxyCosInner: Math.cos(half * (1 - proxy.penumbra)), proxyBehindM: proxy.offsetBehindM }
}

// GLSL's built-ins, so `maskAt` reads as the shader does.
type V3 = Vec3
const add = (a: V3, b: V3): V3 => ({ x: a.x + b.x, y: a.y + b.y, z: a.z + b.z })
const sub = (a: V3, b: V3): V3 => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z })
const mul = (a: V3, k: number): V3 => ({ x: a.x * k, y: a.y * k, z: a.z * k })
const dot = (a: V3, b: V3) => a.x * b.x + a.y * b.y + a.z * b.z
const cross = (a: V3, b: V3): V3 => ({ x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x })
const length = (a: V3) => Math.sqrt(dot(a, a))
const normalize = (a: V3) => mul(a, 1 / length(a))
const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x))
function smoothstep(lo: number, hi: number, x: number): number {
  const t = clamp((x - lo) / (hi - lo), 0, 1)
  return t * t * (3 - 2 * t)
}

type Rect = { position: Vec3; halfWidth: Vec3; halfHeight: Vec3 }

/**
 * [Σ cosEⁿ·g·cosR/r², Σ cosE·cosR/r²] over MASK_SAMPLES × MASK_SAMPLES cell centres of the part [u0, u1] × [v0, v1] of the face (u along
 * the half-width, v along the half-height, −1…1), where g = smoothstep(outer, inner, cosE) when `edge`, else 1. `axis` is the face's unit
 * normal (the way it shines).
 */
function sums(n: number, edge: boolean, outer: number, inner: number, light: Rect, axis: V3, u0: number, u1: number, v0: number, v1: number, point: V3, normal: V3): [number, number] {
  let shaped = 0
  let lambert = 0
  for (let a = 0; a < MASK_SAMPLES; a++) {
    const u = u0 + ((a + 0.5) / MASK_SAMPLES) * (u1 - u0)
    for (let b = 0; b < MASK_SAMPLES; b++) {
      const v = v0 + ((b + 0.5) / MASK_SAMPLES) * (v1 - v0)
      const d = sub(point, add(light.position, add(mul(light.halfWidth, u), mul(light.halfHeight, v))))
      const r2 = dot(d, d)
      if (r2 <= 1e-12) continue
      const r = Math.sqrt(r2)
      const cosE = dot(d, axis) / r
      if (cosE <= 0) continue
      const cosR = Math.max(0, -dot(d, normal) / r)
      const weight = cosR / r2
      let profile = Math.pow(Math.min(cosE, 1), n)
      if (edge) profile *= smoothstep(outer, inner, cosE)
      shaped += profile * weight
      lambert += cosE * weight
    }
  }
  return [shaped, lambert]
}

/**
 * The Lambertian light a planar quadrilateral (the corners p0…p3, in order) gives a point with unit normal `normal`: 2·∫ cosE·cosR / r² dA
 * over its part above the point's horizon. The quadrilateral is first clipped to the half space in front of the point's tangent plane
 * (Sutherland–Hodgman against one plane: at most 5 corners), then Lambert's contour formula, |Σ over the edges of the angle the edge
 * subtends times the unit normal of the plane through it and the point, dotted with `normal`|, is exact for what is left. Without the clip
 * the parts below the horizon would count negatively (a vertical receiver beside a face would cancel its two halves to nothing).
 */
function formFactor(point: V3, normal: V3, p0: V3, p1: V3, p2: V3, p3: V3): number {
  const corners = [p0, p1, p2, p3]
  const poly: V3[] = []
  for (let i = 0; i < 4; i++) {
    const a = corners[i]!
    const b = corners[(i + 1) % 4]!
    const da = dot(sub(a, point), normal)
    const db = dot(sub(b, point), normal)
    if (da >= 0) poly.push(a)
    if (da >= 0 !== db >= 0) poly.push(add(a, mul(sub(b, a), da / (da - db))))
  }
  const n = poly.length
  let f: V3 = { x: 0, y: 0, z: 0 }
  for (let i = 0; i < n; i++) {
    const va = sub(poly[i]!, point)
    const vb = sub(poly[(i + 1) % n]!, point)
    const la = length(va)
    const lb = length(vb)
    if (la <= 1e-9 || lb <= 1e-9) continue
    const a = mul(va, 1 / la)
    const b = mul(vb, 1 / lb)
    const c = cross(a, b)
    const s = length(c)
    if (s > 1e-9) f = add(f, mul(c, Math.atan2(s, dot(a, b)) / s))
  }
  return Math.abs(dot(f, normal))
}

/** The point of the face at (u, v) (each −1…1 along the half-width and half-height). */
const facePoint = (light: Rect, u: number, v: number): V3 => add(light.position, add(mul(light.halfWidth, u), mul(light.halfHeight, v)))

/**
 * The mask at a point `point` with unit normal `normal`, for a rect light at `position` with half-size vectors `halfWidth`, `halfHeight`
 * (three.js's: the light shines along cross(halfHeight, halfWidth), its local -Z). The shader's formula (`rectAreaMaskAt` in the GLSL);
 * any frame works, as long as all vectors are in it (the shader's is the view's).
 */
export function maskAt(mask: AreaLightMask, light: Rect, point: Vec3, normal: Vec3): number {
  if (mask.cosCut <= -1 && mask.exponent <= 1 && mask.proxyShare <= 0) return 1
  const axis = normalize(cross(light.halfHeight, light.halfWidth))
  const sinCut = Math.sqrt(Math.max(0, 1 - mask.cosCut * mask.cosCut))
  const sinEdge = Math.sqrt(Math.max(0, 1 - mask.cosEdge * mask.cosEdge))
  const outer = mask.cosCut * mask.cosEdge - sinCut * sinEdge
  const inner = mask.cosCut * mask.cosEdge + sinCut * sinEdge
  const wl = length(light.halfWidth)
  const hl = length(light.halfHeight)
  const whole = formFactor(point, normal, facePoint(light, -1, -1), facePoint(light, 1, -1), facePoint(light, 1, 1), facePoint(light, -1, 1))
  let result = 1 - mask.spill
  // At full spill control the base's share (1 − spill) is 0: its sums are skipped.
  if (mask.exponent > 1 && mask.spill < 1) {
    const [shaped, lambert] = sums(mask.exponent, false, outer, inner, light, axis, -1, 1, -1, 1, point, normal)
    result *= lambert > 0 ? shaped / lambert : 1
  }
  if (mask.spill > 0) {
    const delta = sub(point, light.position)
    const dist = dot(delta, axis)
    const reach = (dist * Math.sqrt(Math.max(0, 1 - outer * outer))) / Math.max(outer, 1e-3)
    const fu = dot(delta, light.halfWidth) / (wl * wl)
    const fv = dot(delta, light.halfHeight) / (hl * hl)
    const u0 = Math.max(-1, fu - reach / wl)
    const u1 = Math.min(1, fu + reach / wl)
    const v0 = Math.max(-1, fv - reach / hl)
    const v1 = Math.min(1, fv + reach / hl)
    if (dist > 0 && u0 < u1 && v0 < v1) {
      const [shaped, lambert] = sums(mask.exponent, true, outer, inner, light, axis, u0, u1, v0, v1, point, normal)
      const part = formFactor(point, normal, facePoint(light, u0, v0), facePoint(light, u1, v0), facePoint(light, u1, v1), facePoint(light, u0, v1))
      const share = whole > 0 ? clamp(part / whole, 0, 1) : 0
      result += mask.spill * (lambert > 0 ? shaped / lambert : 0) * share
    }
  }
  if (mask.proxyShare <= 0) return result
  const dp = sub(point, sub(light.position, mul(axis, mask.proxyBehindM)))
  const dc2 = dot(dp, dp)
  const dc = Math.sqrt(dc2)
  const cosC = dc > 0 ? dot(dp, axis) / dc : 0
  const falloff = cosC > 0 ? smoothstep(mask.proxyCosOuter, mask.proxyCosInner, cosC) : 0
  const cosRc = dc > 0 ? Math.max(0, -dot(dp, normal) / dc) : 0
  const proxy = whole > 0 && dc2 > 1e-12 ? (4 * wl * hl * falloff * cosRc) / dc2 / (whole / 2) : 0
  return Math.max(0, (result - mask.proxyShare * proxy) / (1 - mask.proxyShare))
}

/** The GLSL of `maskAt`, line by line (appended to `lights_pars_begin`, where the rect lights' uniforms are declared). */
const MASK_PARS = /* glsl */ `
#if NUM_RECT_AREA_LIGHTS > 0

	uniform vec4 rectAreaMask[ NUM_RECT_AREA_LIGHTS ];
	uniform vec4 rectAreaProxy[ NUM_RECT_AREA_LIGHTS ];

	vec2 rectAreaMaskSums( const in float n, const in bool edge, const in float outer, const in float inner, const in RectAreaLight light, const in vec3 axis, const in float u0, const in float u1, const in float v0, const in float v1, const in vec3 point, const in vec3 normal ) {
		float shaped = 0.0;
		float lambert = 0.0;
		for ( int a = 0; a < ${MASK_SAMPLES}; a ++ ) {
			float u = u0 + ( ( float( a ) + 0.5 ) / ${MASK_SAMPLES}.0 ) * ( u1 - u0 );
			for ( int b = 0; b < ${MASK_SAMPLES}; b ++ ) {
				float v = v0 + ( ( float( b ) + 0.5 ) / ${MASK_SAMPLES}.0 ) * ( v1 - v0 );
				vec3 d = point - ( light.position + ( light.halfWidth * u + light.halfHeight * v ) );
				float r2 = dot( d, d );
				if ( r2 <= 1e-12 ) continue;
				float r = sqrt( r2 );
				float cosE = dot( d, axis ) / r;
				if ( cosE <= 0.0 ) continue;
				float cosR = max( 0.0, - dot( d, normal ) / r );
				float weight = cosR / r2;
				float profile = pow( min( cosE, 1.0 ), n );
				if ( edge ) profile *= smoothstep( outer, inner, cosE );
				shaped += profile * weight;
				lambert += cosE * weight;
			}
		}
		return vec2( shaped, lambert );
	}

	float rectAreaMaskFormFactor( const in vec3 point, const in vec3 normal, const in vec3 p0, const in vec3 p1, const in vec3 p2, const in vec3 p3 ) {
		vec3 corners[ 4 ] = vec3[ 4 ]( p0, p1, p2, p3 );
		vec3 poly[ 5 ] = vec3[ 5 ]( vec3( 0.0 ), vec3( 0.0 ), vec3( 0.0 ), vec3( 0.0 ), vec3( 0.0 ) );
		int n = 0;
		for ( int i = 0; i < 4; i ++ ) {
			vec3 a = corners[ i ];
			vec3 b = corners[ ( i + 1 ) % 4 ];
			float da = dot( a - point, normal );
			float db = dot( b - point, normal );
			if ( da >= 0.0 ) { poly[ n ] = a; n ++; }
			if ( ( da >= 0.0 ) != ( db >= 0.0 ) ) { poly[ n ] = a + ( b - a ) * ( da / ( da - db ) ); n ++; }
		}
		vec3 f = vec3( 0.0 );
		for ( int i = 0; i < 5; i ++ ) {
			if ( i >= n ) break;
			vec3 va = poly[ i ] - point;
			vec3 vb = poly[ ( i + 1 ) % n ] - point;
			float la = length( va );
			float lb = length( vb );
			if ( la <= 1e-9 || lb <= 1e-9 ) continue;
			vec3 a = va / la;
			vec3 b = vb / lb;
			vec3 c = cross( a, b );
			float s = length( c );
			if ( s > 1e-9 ) f = f + c * ( atan( s, dot( a, b ) ) / s );
		}
		return abs( dot( f, normal ) );
	}

	vec3 rectAreaMaskFacePoint( const in RectAreaLight light, const in float u, const in float v ) {
		return light.position + ( light.halfWidth * u + light.halfHeight * v );
	}

	float rectAreaMaskAt( const in vec4 mask, const in vec4 proxySpot, const in RectAreaLight light, const in vec3 point, const in vec3 normal ) {
		if ( mask.x <= - 1.0 && mask.w <= 1.0 && proxySpot.x <= 0.0 ) return 1.0;
		vec3 axis = normalize( cross( light.halfHeight, light.halfWidth ) );
		float sinCut = sqrt( max( 0.0, 1.0 - mask.x * mask.x ) );
		float sinEdge = sqrt( max( 0.0, 1.0 - mask.y * mask.y ) );
		float outer = mask.x * mask.y - sinCut * sinEdge;
		float inner = mask.x * mask.y + sinCut * sinEdge;
		float wl = length( light.halfWidth );
		float hl = length( light.halfHeight );
		float whole = rectAreaMaskFormFactor( point, normal, rectAreaMaskFacePoint( light, - 1.0, - 1.0 ), rectAreaMaskFacePoint( light, 1.0, - 1.0 ), rectAreaMaskFacePoint( light, 1.0, 1.0 ), rectAreaMaskFacePoint( light, - 1.0, 1.0 ) );
		float result = 1.0 - mask.z;
		if ( mask.w > 1.0 && mask.z < 1.0 ) {
			vec2 base = rectAreaMaskSums( mask.w, false, outer, inner, light, axis, - 1.0, 1.0, - 1.0, 1.0, point, normal );
			result *= base.y > 0.0 ? base.x / base.y : 1.0;
		}
		if ( mask.z > 0.0 ) {
			vec3 delta = point - light.position;
			float dist = dot( delta, axis );
			float reach = ( dist * sqrt( max( 0.0, 1.0 - outer * outer ) ) ) / max( outer, 1e-3 );
			float fu = dot( delta, light.halfWidth ) / ( wl * wl );
			float fv = dot( delta, light.halfHeight ) / ( hl * hl );
			float u0 = max( - 1.0, fu - reach / wl );
			float u1 = min( 1.0, fu + reach / wl );
			float v0 = max( - 1.0, fv - reach / hl );
			float v1 = min( 1.0, fv + reach / hl );
			if ( dist > 0.0 && u0 < u1 && v0 < v1 ) {
				vec2 inside = rectAreaMaskSums( mask.w, true, outer, inner, light, axis, u0, u1, v0, v1, point, normal );
				float part = rectAreaMaskFormFactor( point, normal, rectAreaMaskFacePoint( light, u0, v0 ), rectAreaMaskFacePoint( light, u1, v0 ), rectAreaMaskFacePoint( light, u1, v1 ), rectAreaMaskFacePoint( light, u0, v1 ) );
				float share = whole > 0.0 ? clamp( part / whole, 0.0, 1.0 ) : 0.0;
				result += mask.z * ( inside.y > 0.0 ? inside.x / inside.y : 0.0 ) * share;
			}
		}
		if ( proxySpot.x <= 0.0 ) return result;
		vec3 dp = point - ( light.position - axis * proxySpot.w );
		float dc2 = dot( dp, dp );
		float dc = sqrt( dc2 );
		float cosC = dc > 0.0 ? dot( dp, axis ) / dc : 0.0;
		float falloff = cosC > 0.0 ? smoothstep( proxySpot.y, proxySpot.z, cosC ) : 0.0;
		float cosRc = dc > 0.0 ? max( 0.0, - dot( dp, normal ) / dc ) : 0.0;
		float proxy = whole > 0.0 && dc2 > 1e-12 ? ( 4.0 * wl * hl * falloff * cosRc ) / dc2 / ( whole / 2.0 ) : 0.0;
		return max( 0.0, ( result - proxySpot.x * proxy ) / ( 1.0 - proxySpot.x ) );
	}

#endif
`

/**
 * three.js's rect-light loop in `lights_fragment_begin`: its declaration, before which the masks are computed, and its call of the shading,
 * whose light colour (so its whole result) is scaled by the light's mask. The masks are computed in a loop of their own that is not unrolled
 * (three.js unrolls its light loops, `#pragma unroll_loop_start`): unrolled, the mask's code would be copied once per rect light, and with
 * the bounce pass's pool of area lights that made the shader slow enough to compile to stall the page (seconds per program on Direct3D).
 */
const RECT_DECLARATION = '\tRectAreaLight rectAreaLight;'
const MASKS = `\tfloat rectAreaMasks[ NUM_RECT_AREA_LIGHTS ];
\tfor ( int m = 0; m < NUM_RECT_AREA_LIGHTS; m ++ ) {
\t\trectAreaMasks[ m ] = rectAreaMaskAt( rectAreaMask[ m ], rectAreaProxy[ m ], rectAreaLights[ m ], geometryPosition, geometryNormal );
\t}

${RECT_DECLARATION}`
const RECT_CALL = 'rectAreaLight = rectAreaLights[ i ];'
const SPOT_CALL = 'getSpotLightInfo( spotLight, geometryPosition, directLight );'
const CUT_SPOT_CALL = `${SPOT_CALL}
\t\tdirectLight.color *= step( 0.0, dot( spotFacePlanes[ i ].xyz, geometryPosition ) + spotFacePlanes[ i ].w );`
const SPOT_PARS = /* glsl */ `
#if NUM_SPOT_LIGHTS > 0
	uniform vec4 spotFacePlanes[ NUM_SPOT_LIGHTS ];
#endif
`
const MASKED_CALL = `${RECT_CALL}
\t\trectAreaLight.color *= rectAreaMasks[ i ];`

/** The most rect lights a scene can mask: the uniform array is this long, shared by every material (the shader reads its first ones). */
export const MAX_MASKED_RECT_LIGHTS = 64

const values = new Float32Array(MAX_MASKED_RECT_LIGHTS * 4)
const proxyValues = new Float32Array(MAX_MASKED_RECT_LIGHTS * 4)
const PROFILE_NONE = [NO_MASK.cosCut, NO_MASK.cosEdge, NO_MASK.spill, NO_MASK.exponent]
const PROXY_NONE = [NO_MASK.proxyShare, NO_MASK.proxyCosOuter, NO_MASK.proxyCosInner, NO_MASK.proxyBehindM]
for (let i = 0; i < MAX_MASKED_RECT_LIGHTS; i++) {
  values.set(PROFILE_NONE, i * 4)
  proxyValues.set(PROXY_NONE, i * 4)
}

/**
 * The masks of the rect lights in the order the renderer gives them to the shader, 4 floats each. One array for every material: three.js
 * clones a material's uniforms from its ShaderLib entry but keeps a typed array by reference (UniformsUtils.cloneUniforms), and uploads a
 * material's uniforms on its first use in each render, so filling it before the render reaches every material. The whole array is
 * uploaded; the GL ignores values past the shader's array (OpenGL ES 3.0, "Uniform Variables": elements past the highest index are ignored).
 */
export function areaLightMaskValues(): Float32Array {
  return values
}

/** The rect lights' shadow proxies (`rectAreaProxy`), in the same order and shared the same way as `areaLightMaskValues`. */
export function areaLightProxyValues(): Float32Array {
  return proxyValues
}

// A soft box's face plane (ruling R18). A soft box's proxy spot stands behind the face (at a narrowed beam's virtual apex, metres behind:
// softboxProxy.ts), and its shadow camera starts at the face, so without a cut it would light, unshadowed, whatever faces it behind the
// face: the box's own shell, a person behind the lamp. Nothing behind the face takes light from it: each spot's direct light is multiplied
// by step(0, n·x + w), (n, w) its face plane in view space with n the way it shines (a hard cut: the face is the aperture). A spot without
// a face (every other spot, the frames') has (0, 0, 0, 1): a factor of exactly 1. Filled per render in the renderer's order of spot
// lights (`spotLightsInRenderOrder`), shared by every material like the masks.

/** The most spot lights a scene can cut by a face plane: the uniform array is this long, shared by every material. */
export const MAX_SPOT_FACE_PLANES = 64

const PLANE_NONE = [0, 0, 0, 1]
const planeValues = new Float32Array(MAX_SPOT_FACE_PLANES * 4)
for (let i = 0; i < MAX_SPOT_FACE_PLANES; i++) planeValues.set(PLANE_NONE, i * 4)

/** The spot lights' face planes (`spotFacePlanes`, view space), in the shader's order of spot lights, shared like `areaLightMaskValues`. */
export function spotFacePlaneValues(): Float32Array {
  return planeValues
}

let installed = false

/**
 * Patches three.js's shaders once (before any rect light is drawn, like RectAreaLightUniformsLib.init): each rect light's shading in
 * MeshStandardMaterial and MeshPhysicalMaterial is multiplied by its mask from `rectAreaMask`. Materials compiled after this get the
 * uniform; one compiled earlier without rect lights is compiled again when the first rect light arrives (its light count changes).
 */
export function installAreaLightMask(): void {
  if (installed) return
  const chunks = THREE.ShaderChunk as unknown as Record<string, string>
  const begin = chunks.lights_fragment_begin!
  if (begin.split(RECT_CALL).length !== 2 || begin.split(RECT_DECLARATION).length !== 2 || begin.split(SPOT_CALL).length !== 2)
    throw new Error('three.js lights_fragment_begin changed: the area light mask cannot be applied')
  installed = true
  chunks.lights_fragment_begin = begin.replace(RECT_DECLARATION, MASKS).replace(RECT_CALL, MASKED_CALL).replace(SPOT_CALL, CUT_SPOT_CALL)
  chunks.lights_pars_begin = chunks.lights_pars_begin + MASK_PARS + SPOT_PARS
  for (const lib of [THREE.ShaderLib.standard, THREE.ShaderLib.physical]) {
    lib.uniforms.rectAreaMask = { value: values }
    lib.uniforms.rectAreaProxy = { value: proxyValues }
    lib.uniforms.spotFacePlanes = { value: planeValues }
  }
}

const masks = new WeakMap<THREE.RectAreaLight, AreaLightMask>()
/** Lights with a mask now (a weak map cannot be counted): while there are none, the array is not refilled. */
const masked = new Set<THREE.RectAreaLight>()

/** Sets a rect light's mask (null: none, as for the bounce pass's and frames' lights). Used from the next render on. */
export function setAreaLightMask(light: THREE.RectAreaLight, mask: AreaLightMask | null): void {
  if (!mask || passesAll(mask)) {
    masks.delete(light)
    masked.delete(light)
  } else {
    masks.set(light, mask)
    masked.add(light)
  }
}

/**
 * The rect lights a render of `scene` with `camera` shades, in the shader's order: three.js collects lights depth first in scene order,
 * skipping invisible subtrees and lights off the camera's layers (WebGLRenderer `projectObject`), and then sorts them with shadow-casting
 * and textured lights first (WebGLLights `setup`), which a rect light never is, so their order among themselves is kept (a stable sort).
 */
export function rectLightsInRenderOrder(scene: THREE.Object3D, camera: THREE.Camera): THREE.RectAreaLight[] {
  const out: THREE.RectAreaLight[] = []
  const walk = (o: THREE.Object3D) => {
    if (!o.visible) return
    if ((o as THREE.RectAreaLight).isRectAreaLight && o.layers.test(camera.layers)) out.push(o as THREE.RectAreaLight)
    for (const child of o.children) walk(child)
  }
  walk(scene)
  return out
}

const facePlanes = new WeakMap<THREE.SpotLight, number>()
/** Spots with a face plane now: while there are none, the array is not refilled. */
const faced = new Set<THREE.SpotLight>()

/**
 * Sets the face plane of a spot: `aheadM` metres ahead of it along its axis (towards its target), across the axis; what is behind that
 * plane takes no light from it (null: none, lit everywhere). Used from the next render on.
 */
export function setSpotFacePlane(light: THREE.SpotLight, aheadM: number | null): void {
  if (aheadM === null || !Number.isFinite(aheadM)) {
    facePlanes.delete(light)
    faced.delete(light)
  } else {
    facePlanes.set(light, aheadM)
    faced.add(light)
  }
}

/**
 * The spot lights a render of `scene` with `camera` shades, in the shader's order: collected as `rectLightsInRenderOrder` collects rect
 * lights, then sorted as WebGLLights `setup` sorts all lights, shadow-casting ones first, then those with a map (`shadowCastingAndTexturing
 * LightsFirst`, a stable sort: the spots keep their scene order within each kind). Sorting the spots alone gives their order among all lights.
 */
export function spotLightsInRenderOrder(scene: THREE.Object3D, camera: THREE.Camera): THREE.SpotLight[] {
  const out: THREE.SpotLight[] = []
  const walk = (o: THREE.Object3D) => {
    if (!o.visible) return
    if ((o as THREE.SpotLight).isSpotLight && o.layers.test(camera.layers)) out.push(o as THREE.SpotLight)
    for (const child of o.children) walk(child)
  }
  walk(scene)
  const rank = (l: THREE.SpotLight) => (l.castShadow ? 2 : 0) + (l.map ? 1 : 0)
  return out.sort((a, b) => rank(b) - rank(a))
}

const origin = new THREE.Vector3()
const aim = new THREE.Vector3()
const normal = new THREE.Vector3()

/** Fills the face planes for a render of `scene` with `camera`, in view space (three.js lights in view space too: WebGLLights `setupView`). */
function updateSpotFacePlanes(scene: THREE.Object3D, camera: THREE.Camera): void {
  for (let i = 0; i < planesFilled; i++) planeValues.set(PLANE_NONE, i * 4)
  planesFilled = 0
  if (faced.size === 0) return
  const lights = spotLightsInRenderOrder(scene, camera)
  const n = Math.min(lights.length, MAX_SPOT_FACE_PLANES)
  for (let i = 0; i < n; i++) {
    const light = lights[i]!
    const ahead = facePlanes.get(light)
    if (ahead === undefined) continue
    // As WebGLLights: the spot shines from its world position towards its target's.
    origin.setFromMatrixPosition(light.matrixWorld)
    aim.setFromMatrixPosition(light.target.matrixWorld)
    normal.subVectors(aim, origin)
    if (normal.lengthSq() < 1e-12) continue
    normal.normalize()
    origin.addScaledVector(normal, ahead).applyMatrix4(camera.matrixWorldInverse)
    normal.transformDirection(camera.matrixWorldInverse)
    planeValues.set([normal.x, normal.y, normal.z, -normal.dot(origin)], i * 4)
  }
  planesFilled = n
}

/** How many entries the last fill wrote with a mask (the rest already pass everything). */
let filled = 0
/** How many face planes the last fill wrote (the rest are none). */
let planesFilled = 0

/** Fills the uniform arrays (masks, proxies, spot face planes) for a render of `scene` with `camera` (the scene's `onBeforeRender`). */
export function updateAreaLightMasks(scene: THREE.Object3D, camera: THREE.Camera): void {
  updateSpotFacePlanes(scene, camera)
  for (let i = 0; i < filled; i++) {
    values.set(PROFILE_NONE, i * 4)
    proxyValues.set(PROXY_NONE, i * 4)
  }
  filled = 0
  if (masked.size === 0) return
  const lights = rectLightsInRenderOrder(scene, camera)
  const n = Math.min(lights.length, MAX_MASKED_RECT_LIGHTS)
  for (let i = 0; i < n; i++) {
    const m = masks.get(lights[i]!)
    if (!m) continue
    values.set([m.cosCut, m.cosEdge, m.spill, m.exponent], i * 4)
    proxyValues.set([m.proxyShare, m.proxyCosOuter, m.proxyCosInner, m.proxyBehindM], i * 4)
  }
  filled = n
}

const attached = new WeakSet<THREE.Scene>()

/** Makes every render of `scene` fill the masks first (once per scene; an `onBeforeRender` already set is still called). */
export function attachAreaLightMasks(scene: THREE.Scene): void {
  if (attached.has(scene)) return
  attached.add(scene)
  const before = scene.onBeforeRender.bind(scene)
  scene.onBeforeRender = (renderer, s, camera, ...rest) => {
    before(renderer, s, camera, ...rest)
    updateAreaLightMasks(s, camera)
  }
}
