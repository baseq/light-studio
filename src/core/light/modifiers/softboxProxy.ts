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
// - A grid: a = its outer cut-off and p its soft edge's share of it, so the spot's edge is the grid's (smoothstep between the edge's ends,
//   in cosθ, as `softboxProfile`). Beyond the cut-off the spot gives nothing; the spill there is the area light's.
// - A narrowed parabolic: a = where its cosⁿθ falls to 1% (`softboxBeamHalfRad`), p = 1.

/** How far behind the face the spot stands: just behind it (a spot of the whole half space needs no set-back to light through the face). */
export const SOFTBOX_PROXY_BEHIND_M = 0.01

/**
 * The hidden shadow spot of a soft box face `e`: how far behind the face (along the lamp's +Z, local) it stands, its cone (twice its
 * half-angle) and edge, its on-axis candela and the share of the face's light it takes. Its candela is `share` of the face's on-axis
 * intensity (`areaIntensityToward` on the axis: luminance x area); the area light keeps `1 - share` of the luminance, so on the axis the two
 * give the face's intensity, and off it they follow the face's profile (see above). A dark face gives 0 candela.
 */
export function softboxProxy(e: AreaEmitter): { offsetBehindM: number; coneDeg: number; penumbra: number; candela: number; share: number } {
  const half = e.box ? softboxBeamHalfRad(e.box) : Math.PI / 2
  // The grid's edge is the spot's edge when the grid's cut-off is what ends the beam.
  const gridEnds = e.box !== null && e.box.grid && half === softboxGridCutoffRad(e.box)
  const penumbra = gridEnds ? Math.min(1, ((GRID_EDGE_DEG * Math.PI) / 180) / half) : 1
  const onAxis = areaIntensityToward(e, 1)
  return {
    offsetBehindM: SOFTBOX_PROXY_BEHIND_M,
    coneDeg: (2 * half * 180) / Math.PI,
    penumbra,
    candela: Number.isFinite(onAxis) && onAxis > 0 ? FRAME_SPOT_SHARE * onAxis : 0,
    share: FRAME_SPOT_SHARE,
  }
}
