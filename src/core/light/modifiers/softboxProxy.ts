import { FRAME_SPOT_SHARE } from '../bounce'
import { areaFlux, type AreaEmitter } from '../emitter'
import { spotCandela } from '../photometry'

// A soft box's shadow (design: docs/superpowers/specs/2026-12-11-light-modifiers-softbox-design.md, "Simulation" 5): three.js's area light
// casts none, so a casting soft-boxed lamp also has a hidden spot behind its face, as a diffusion frame does (bounce.ts, `withFrameShadows`):
// the spot carries FRAME_SPOT_SHARE of the face's light and casts the shadow; the area light keeps the rest.

/**
 * The proxy's cone and edge: 120 degrees fading over all of it, the frame spot's (a wide, soft source; a diffused face sends light over the
 * whole front hemisphere, about half of it within 45 degrees of its axis).
 */
export const SOFTBOX_PROXY_CONE_DEG = 120
export const SOFTBOX_PROXY_PENUMBRA = 1

/**
 * The hidden shadow spot of a soft box face `e`: how far behind the face (along the lamp's +Z, local) it stands, its cone, its on-axis candela
 * and the share of the face's light it takes. It stands where its cone just meets the face's longer side, so its light, spread from there,
 * leaves through the face as the face's does. Its candela carries `share` of the face's flux (`areaFlux`: the light leaving the box, less
 * than π·nits·A with a grid or a narrowed parabolic), counted over its cone as three.js's spot spreads it (`spotCandela`), so the proxy and
 * the area light at `1 - share` together send out the face's light. A dark face gives 0 candela.
 */
export function softboxProxy(e: AreaEmitter): { offsetBehindM: number; coneDeg: number; candela: number; share: number } {
  const side = Math.max(e.widthM, e.heightM)
  const offset = side / 2 / Math.tan((SOFTBOX_PROXY_CONE_DEG * Math.PI) / 360)
  const flux = areaFlux(e)
  return {
    offsetBehindM: Number.isFinite(offset) && offset > 0 ? offset : 0,
    coneDeg: SOFTBOX_PROXY_CONE_DEG,
    candela: spotCandela(FRAME_SPOT_SHARE * (Number.isFinite(flux) ? flux : 0), SOFTBOX_PROXY_CONE_DEG, SOFTBOX_PROXY_PENUMBRA),
    share: FRAME_SPOT_SHARE,
  }
}
