import { FRAME_SPOT_SHARE } from '../bounce'
import { areaIntensityToward, type AreaEmitter } from '../emitter'
import { GRID_EDGE_DEG, softboxBeamHalfRad, softboxGridCutoffRad } from './softbox'

// A soft box's shadow (design: docs/superpowers/specs/2026-12-11-light-modifiers-softbox-design.md, "Simulation" 5): three.js's area light
// casts none, so a casting soft-boxed lamp also has a hidden spot just behind its face, as a diffusion frame does (bounce.ts,
// `withFrameShadows`): the spot carries FRAME_SPOT_SHARE of the face's light and casts the shadow; the area light keeps the rest.
//
// The spot is shaped like the face's beam, so the picture keeps the meter's reading at every angle, not only its total:
// - three.js lights a spot of half-angle `a` and edge (penumbra) p at smoothstep(cos a, cos(a(1 − p)), cosθ) of its on-axis candela.
// - A diffused face without a grid: a = 90°, p = 1, so smoothstep(0, 1, cosθ) = 3cos²θ − 2cos³θ, whose weighted solid angle is exactly π,
//   as the cosine's is: the same on-axis intensity, the same flux, and nearly the cosine's shape (0.95 against 0.87 at 30°, equal at 60°).
// - A grid: a = its outer cut-off, narrowed for the apex (below), and p the grid's 8° soft edge's share of it. Beyond the cut-off the spot
//   gives nothing; the spill there is the area light's.
// - A narrowed parabolic: a = where its cosⁿθ falls to 1% (`softboxBeamHalfRad`), narrowed for the apex, p = 1.
//
// Where the spot stands (ruling R16). A diffused box's spot is just behind its face. A narrowed beam's (a grid that cuts, a bare
// parabolic) stands at the beam's virtual apex: behind the face by r / tan(a), r = √(A / π) the radius of a disc of the face's area. Up
// close a gridded face lights a point only from the disc of it inside the cut-off seen from there, so its light is nearly flat with
// distance (about L·π·tan²(a) once the disc is inside the face) where a spot at the face would fall as 1/d² and out-shine it by stops
// (4.5 stops at 0.5 m under a 20° grid). From the apex the spot falls as 1/(d + D)²: the light of the face's disc seen through the cone. Its
// candela stays the face's on-axis share; the area light carries the rest (areaLightMask.ts, R14), which it can only add to, so the spot
// must nowhere out-shine the face: its cone, from the apex, is fitted to the face's narrower side (half-angle atan(min(w, h) / 2 / r ·
// tan(a)), lighting no further off the axis than that side does through the grid, at any distance), with the grid's 8° edge inside it.
// Its shadow camera starts just short of the face (`shadowNearM`), so what is between the apex and the face (behind the lamp, the box's
// own body) casts no shadow.

/** How far behind the face a diffused box's spot stands: just behind it (a spot of the whole half space needs no set-back to light through the face). */
export const SOFTBOX_PROXY_BEHIND_M = 0.01

/** How far short of the face a set-back spot's shadow camera starts: what is within this of the face's plane, behind it, still casts. */
export const SOFTBOX_PROXY_NEAR_MARGIN_M = 0.01

/** How far behind the face of `e` its proxy spot stands: at a narrowed beam's virtual apex √(A / π) / tan(half-angle), else 1 cm. */
export function softboxProxyBehindM(e: AreaEmitter): number {
  const half = e.box ? softboxBeamHalfRad(e.box) : Math.PI / 2
  if (!(half < Math.PI / 2)) return SOFTBOX_PROXY_BEHIND_M
  return Math.max(SOFTBOX_PROXY_BEHIND_M, Math.sqrt((e.widthM * e.heightM) / Math.PI) / Math.tan(half))
}

/**
 * The hidden shadow spot of a soft box face `e`: how far behind the face (along the lamp's +Z, local) it stands (`softboxProxyBehindM`),
 * where its shadow camera starts (`shadowNearM`, from the spot: just short of the face; 0 for a spot just behind it, which keeps the
 * shadow fitter's own near plane), its cone (twice its half-angle) and edge, its on-axis candela and the share of the face's light it takes. Its candela is `share` of the face's on-axis
 * intensity (`areaIntensityToward` on the axis: luminance x area); the area light keeps `1 - share` of the luminance, so on the axis the two
 * give the face's intensity, and off it they follow the face's profile (see above). A dark face gives 0 candela.
 */
export function softboxProxy(e: AreaEmitter): { offsetBehindM: number; shadowNearM: number; coneDeg: number; penumbra: number; candela: number; share: number } {
  const beam = e.box ? softboxBeamHalfRad(e.box) : Math.PI / 2
  const behind = softboxProxyBehindM(e)
  const half = behind > SOFTBOX_PROXY_BEHIND_M ? Math.atan((Math.min(e.widthM, e.heightM) / 2 / Math.sqrt((e.widthM * e.heightM) / Math.PI)) * Math.tan(beam)) : beam
  // The grid's edge is the spot's edge when the grid's cut-off is what ends the beam.
  const gridEnds = e.box !== null && e.box.grid && beam === softboxGridCutoffRad(e.box)
  const penumbra = gridEnds ? Math.min(1, ((GRID_EDGE_DEG * Math.PI) / 180) / half) : 1
  const onAxis = areaIntensityToward(e, 1)
  return {
    offsetBehindM: behind,
    shadowNearM: behind > SOFTBOX_PROXY_BEHIND_M ? behind - SOFTBOX_PROXY_NEAR_MARGIN_M : 0,
    coneDeg: (2 * half * 180) / Math.PI,
    penumbra,
    candela: Number.isFinite(onAxis) && onAxis > 0 ? FRAME_SPOT_SHARE * onAxis : 0,
    share: FRAME_SPOT_SHARE,
  }
}
