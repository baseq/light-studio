import { z } from 'zod'

/**
 * The soft box: a modifier fitted to a lamp (design: docs/superpowers/specs/2026-12-11-light-modifiers-softbox-design.md, "Simulation").
 * This module is the only model of it: the renderer, the meter, the bounce pass and the plan all call these functions, never copies.
 *
 * The lamp sits at the back of the box; its light leaves through the front face, directly or after bouncing off the interior, and through
 * up to two diffusion layers (the inner baffle and the front) and an optional grid. What leaves is modelled by:
 * - the output factor: the share of the lamp's lumens that leaves the front (interior × diffusion × grid);
 * - the emitting face: a rectangle of the shape's area and the box's aspect, shrunk by the uniformity (a less diffused box is a smaller,
 *   brighter, harder source);
 * - the angular profile: Lambertian, narrowed by a bare parabolic's geometry, cut by a grid.
 *
 * Lengths in the record are centimetres (as the owner specified); the functions return metres and radians. Every function clamps its input
 * (NaN reads as the lower limit, as in photometry.ts), so a record that has not been validated still gives finite, in-range answers.
 *
 * This file imports nothing from src/core/schema/types.ts: types.ts imports `ModifierSchema` from here (via index.ts).
 */

export const SOFTBOX_SHAPES = ['rectangle', 'square', 'octagon', 'strip', 'parabolic'] as const
export type SoftboxShape = (typeof SOFTBOX_SHAPES)[number]

/** The grids sold for soft boxes, by their rated full angle in degrees. */
export const GRID_DEGS = [20, 30, 40, 50] as const

export const SOFTBOX_INTERIORS = ['silver', 'white'] as const
export type SoftboxInterior = (typeof SOFTBOX_INTERIORS)[number]

/**
 * Default reflective efficiency of each interior, picked with the interior and fine-tuned by its slider: a silver lining reflects about 90 %
 * (specular, metallised fabric), a white one about 80 % (diffuse) — typical figures for soft box linings.
 */
export const INTERIOR_EFFICIENCY = { silver: 0.9, white: 0.8 } as const

const MIN_SIDE_CM = 20
const MAX_SIDE_CM = 200
const MIN_DEPTH_CM = 10
const MAX_DEPTH_CM = 100

const num = z.number().finite()

export const SoftboxSchema = z.object({
  kind: z.literal('softbox'),
  enabled: z.boolean(),
  shape: z.enum(SOFTBOX_SHAPES),
  widthCm: num.min(MIN_SIDE_CM).max(MAX_SIDE_CM),
  heightCm: num.min(MIN_SIDE_CM).max(MAX_SIDE_CM),
  depthCm: num.min(MIN_DEPTH_CM).max(MAX_DEPTH_CM),
  keepAspect: z.boolean(),
  frontDiffusion: z.boolean(),
  innerDiffusion: z.boolean(),
  diffusionStrength: num.min(0).max(1),
  interior: z.enum(SOFTBOX_INTERIORS),
  reflectiveEfficiency: num.min(0).max(1),
  grid: z.boolean(),
  gridDeg: z.literal(GRID_DEGS),
  spillControl: num.min(0).max(1),
  rollDeg: num.min(0).max(360),
  showBody: z.boolean(),
})
export type Softbox = z.infer<typeof SoftboxSchema>

/** A new soft box (the spec's table). The factory, Reset and the 9 → 10 migration all start from it. */
export const SOFTBOX_DEFAULTS: Softbox = Object.freeze<Softbox>({
  kind: 'softbox',
  enabled: true,
  shape: 'rectangle',
  widthCm: 90,
  heightCm: 120,
  depthCm: 45,
  keepAspect: false,
  frontDiffusion: true,
  innerDiffusion: true,
  diffusionStrength: 1,
  interior: 'silver',
  reflectiveEfficiency: INTERIOR_EFFICIENCY.silver,
  grid: false,
  gridDeg: 40,
  spillControl: 1,
  rollDeg: 0,
  showBody: true,
})

/** The sizes a shape takes when it is picked; the rest comes from the defaults. */
const SHAPE_SIZES: Record<SoftboxShape, Pick<Softbox, 'widthCm' | 'heightCm' | 'depthCm'>> = {
  rectangle: { widthCm: 90, heightCm: 120, depthCm: 45 },
  square: { widthCm: 90, heightCm: 90, depthCm: 45 },
  octagon: { widthCm: 120, heightCm: 120, depthCm: 45 },
  strip: { widthCm: 30, heightCm: 120, depthCm: 45 },
  parabolic: { widthCm: 120, heightCm: 120, depthCm: 90 },
}

/** A new soft box of `shape`, at that shape's default size. */
export function softboxDefaultsFor(shape: SoftboxShape): Softbox {
  return { ...SOFTBOX_DEFAULTS, shape, ...SHAPE_SIZES[shape] }
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v))
}

/** NaN reads as the lower limit. */
function limited(v: number, lo: number, hi: number): number {
  return Number.isNaN(v) ? lo : clamp(v, lo, hi)
}

/** A typed side length: not finite or not positive reads as the smallest side. */
function sideOrMin(v: number): number {
  return Number.isFinite(v) && v > 0 ? v : MIN_SIDE_CM
}

/**
 * The box after a change of width and/or height. While `keepAspect` is on, or the shape is square (locked 1:1), the changed side sets the
 * other through the box's ratio (width wins if both are given), and the pair is scaled into 20–200 cm with the ratio kept. Otherwise each
 * side is clamped on its own. A value that is not a positive number reads as 20 cm.
 */
export function resizeSoftbox(box: Softbox, change: { widthCm?: number; heightCm?: number }): Softbox {
  const locked = box.keepAspect || box.shape === 'square'
  if (!locked) {
    return {
      ...box,
      widthCm: change.widthCm === undefined ? box.widthCm : limited(sideOrMin(change.widthCm), MIN_SIDE_CM, MAX_SIDE_CM),
      heightCm: change.heightCm === undefined ? box.heightCm : limited(sideOrMin(change.heightCm), MIN_SIDE_CM, MAX_SIDE_CM),
    }
  }
  const stored = box.heightCm / box.widthCm
  const ratio = box.shape === 'square' || !Number.isFinite(stored) || stored <= 0 ? 1 : stored
  let w: number
  let h: number
  if (change.widthCm !== undefined) {
    w = sideOrMin(change.widthCm)
    h = w * ratio
  } else if (change.heightCm !== undefined) {
    h = sideOrMin(change.heightCm)
    w = h / ratio
  } else {
    return { ...box }
  }
  const down = Math.min(1, MAX_SIDE_CM / Math.max(w, h))
  const up = Math.max(1, MIN_SIDE_CM / Math.min(w * down, h * down))
  const k = down * up
  // A ratio past 10:1 cannot fit both limits; the clamp below then keeps each side valid at the ratio's expense.
  return { ...box, widthCm: clamp(w * k, MIN_SIDE_CM, MAX_SIDE_CM), heightCm: clamp(h * k, MIN_SIDE_CM, MAX_SIDE_CM) }
}

/** Width and height of the front opening in metres, clamped to 0.2–2 m. */
function openingM(box: Softbox): { w: number; h: number } {
  return { w: limited(box.widthCm, MIN_SIDE_CM, MAX_SIDE_CM) / 100, h: limited(box.heightCm, MIN_SIDE_CM, MAX_SIDE_CM) / 100 }
}

/** Depth in metres, clamped to 0.1–1 m. */
function depthM(box: Softbox): number {
  return limited(box.depthCm, MIN_DEPTH_CM, MAX_DEPTH_CM) / 100
}

/** Leg of an octagon's corner cut, as a share of the side it cuts: a regular octagon in a unit square cuts 1 / (2 + √2) from each corner. */
const OCTAGON_CUT = 1 / (2 + Math.SQRT2)

/**
 * Area (m²) and perimeter (m) of the shape's front opening in its `w × h` bounding box (geometry): a rectangle, square or strip fills it;
 * an octagon is the regular octagon scaled to it (area 2(√2 − 1)·w·h ≈ 0.828·w·h); a parabolic box is round, the ellipse (π/4·w·h, its
 * perimeter by Ramanujan's approximation).
 */
function shapeGeometry(box: Softbox): { area: number; perimeter: number } {
  const { w, h } = openingM(box)
  switch (box.shape) {
    case 'octagon':
      return {
        area: w * h * (1 - 2 * OCTAGON_CUT * OCTAGON_CUT),
        perimeter: (2 * (w + h)) / (1 + Math.SQRT2) + 4 * OCTAGON_CUT * Math.hypot(w, h),
      }
    case 'parabolic': {
      const a = w / 2
      const b = h / 2
      return { area: Math.PI * a * b, perimeter: Math.PI * (3 * (a + b) - Math.sqrt((3 * a + b) * (a + 3 * b))) }
    }
    default:
      return { area: w * h, perimeter: 2 * (w + h) }
  }
}

/**
 * Share of the lamp's light that reaches the front face after the interior (0, 1]: a function of the lining's reflective efficiency ρ and
 * the box's depth against its opening.
 *
 * The box is treated as a cavity of depth d whose opening has the shape's hydraulic radius r = 2·area / perimeter (the radius of a round
 * opening; narrower for a strip), with the lamp a cosine emitter at the back, on the axis.
 * - Direct: the share of a cosine emitter's flux that reaches a coaxial disc of radius r at distance d is r² / (r² + d²) (the view factor
 *   from a small area to a parallel disc, any radiative-transfer table). It leaves without touching the walls.
 * - The rest hits the walls. Each reflection keeps ρ of it; a reflected ray leaves through the opening with the chance that the opening is
 *   of the cavity's area, A / (A + perimeter·d) = r / (r + 2d) (the integrating-cavity approximation), or hits a wall again. Summing the
 *   bounces: ρ·p / (1 − ρ·(1 − p)).
 * A deeper box sends less light out directly and keeps the rest for more bounces, so it loses more; ρ = 1 loses nothing; ρ = 0 keeps only
 * the direct share, which is never 0. For the default 90×120×45 silver box this keeps about 0.90 (a sixth of a stop), in line with the
 * small interior loss manufacturers quote for silver linings next to the diffusion's 1½ stops.
 */
function interiorTransmission(box: Softbox): number {
  const { area, perimeter } = shapeGeometry(box)
  const r = (2 * area) / perimeter
  const d = depthM(box)
  const rho = limited(box.reflectiveEfficiency, 0, 1)
  const direct = (r * r) / (r * r + d * d)
  const exit = r / (r + 2 * d)
  // min: at ρ = 1 the sum is 1 up to rounding.
  return Math.min(1, direct + (1 - direct) * ((rho * exit) / (1 - rho * (1 - exit))))
}

/** Stops lost at full strength by the inner baffle and the front diffusion: typical manufacturer figures (½ stop and 1 stop). */
export const INNER_DIFFUSION_STOPS = 0.5
export const FRONT_DIFFUSION_STOPS = 1
const FULL_DIFFUSION_STOPS = INNER_DIFFUSION_STOPS + FRONT_DIFFUSION_STOPS

/** Stops the diffusion layers lose: each layer that is on loses its figure scaled linearly in stops by `diffusionStrength`. */
function diffusionStops(box: Softbox): number {
  const s = limited(box.diffusionStrength, 0, 1)
  return s * ((box.innerDiffusion ? INNER_DIFFUSION_STOPS : 0) + (box.frontDiffusion ? FRONT_DIFFUSION_STOPS : 0))
}

/**
 * Uniformity of a box with no diffusion at all, by interior: the share of the face's area that effectively emits. A bare silver box shows
 * the lamp and its mirror images in the specular lining as a central hot spot, about two stops brighter than the face's edge (an effective
 * area of about ¼); a white lining scatters, so the walls themselves glow and the fall-off is about one stop (about ½). Estimates from the
 * hot spot seen in typical photographs of soft boxes with the diffusion removed; the spec fixes only their order (silver below white).
 */
export const BARE_UNIFORMITY: Record<SoftboxInterior, number> = { silver: 0.25, white: 0.5 }

/**
 * How evenly the face emits, in (0, 1]: exactly 1 with both layers on at full strength, whatever the interior; below that it falls
 * geometrically with the stops of diffusion missing, from 1 to the interior's bare figure: u = bare^(1 − stops / 1.5). Each stop of
 * diffusion spreads the light over the face by the same factor, so it is linear in stops, as the transmission is.
 */
export function softboxUniformity(box: Softbox): number {
  const missing = 1 - diffusionStops(box) / FULL_DIFFUSION_STOPS
  return Math.pow(BARE_UNIFORMITY[box.interior] ?? BARE_UNIFORMITY.silver, missing)
}

/**
 * The effective emitting face: a rectangle of the shape's area with the box's aspect (width / height), scaled by √u so its area is the
 * shape's area × u, and rolled by `rollDeg` about the box's axis. The renderer's area light is this rectangle (rect lights only).
 */
export function softboxFace(box: Softbox): { widthM: number; heightM: number; rollRad: number } {
  const { w, h } = openingM(box)
  const shown = shapeGeometry(box).area * softboxUniformity(box)
  return {
    widthM: Math.sqrt((shown * w) / h),
    heightM: Math.sqrt((shown * h) / w),
    rollRad: (limited(box.rollDeg, 0, 360) * Math.PI) / 180,
  }
}

/**
 * Width in degrees of a grid's soft edge, centred on its rated half-angle (full inside half − 4°, dark beyond half + 4°). A grid's cells
 * are fabric: their walls have thickness and sag, and the cells across the face are not all parallel, so the cut-off of the whole grid is
 * spread over a few degrees instead of being a step. 8° is an estimate of that spread for typical fabric egg-crate grids (cells of about
 * 4–5 cm with a depth set by the rated angle); it must stay under 10° so the edges of neighbouring rated angles do not overlap.
 */
export const GRID_EDGE_DEG = 8

/**
 * The beam exponent n of the base profile cosⁿθ. 1 (Lambertian) for a diffused face. A parabolic box without front diffusion is a reflector
 * that narrows the beam: n is set so the profile is at half at θ = atan((width / 2) / depth), the angle under which the rim is seen from the
 * focus; never below 1 (a shallow parabolic is no wider than a diffused face).
 */
export function softboxBeamExponent(box: Softbox): number {
  if (box.shape !== 'parabolic' || box.frontDiffusion) return 1
  const { w } = openingM(box)
  const cosHalf = Math.cos(Math.atan(w / 2 / depthM(box)))
  return Math.max(1, Math.log(0.5) / Math.log(cosHalf))
}

/** The grid's rated half-angle in degrees (its `gridDeg` held to the rated angles' range, halved). */
const GRID_DEG_MIN = Math.min(...GRID_DEGS)
const GRID_DEG_MAX = Math.max(...GRID_DEGS)
const gridHalfDeg = (box: Softbox) => limited(box.gridDeg, GRID_DEG_MIN, GRID_DEG_MAX) / 2

/**
 * The grid's outer cut-off (radians from the axis): the outer end of its soft edge, past which only the spill (`1 − spillControl`) gets
 * through. The one source of this angle: the profile, the bounce pass's beam and the renderer's shadow proxy all use it.
 */
export function softboxGridCutoffRad(box: Softbox): number {
  return ((gridHalfDeg(box) + GRID_EDGE_DEG / 2) * Math.PI) / 180
}

/** Cosines of the outer and inner ends of the grid's soft edge. */
function gridEdge(box: Softbox): { outer: number; inner: number } {
  return {
    outer: Math.cos(softboxGridCutoffRad(box)),
    inner: Math.cos(((gridHalfDeg(box) - GRID_EDGE_DEG / 2) * Math.PI) / 180),
  }
}

/** Where a narrowed beam is taken to end: the angle at which its profile has fallen to this share of on-axis. */
export const BEAM_END_SHARE = 0.01

/**
 * Whether the box's grid cuts anything: it is on and its spill control is above 0. At spill control 0 the grid lets everything through
 * (what the grid lets through is 1 at every angle), so the box is exactly the box without a grid, everywhere: profile, beam, proxy and shader mask.
 */
export function softboxGridCuts(box: Softbox): boolean {
  return box.grid && limited(box.spillControl, 0, 1) > 0
}

/**
 * The half-angle (radians) of the box's beam, past which its profile gives no light, or (with a grid letting spill through) only the
 * spill: the grid's outer cut-off with a grid that cuts (`softboxGridCuts`); for a narrowed parabolic (cosⁿθ, n > 1) the angle where
 * cosⁿθ falls to BEAM_END_SHARE (1%: what is left beyond it is under 1% of on-axis, and its share of the flux, cos^(n+1), smaller still);
 * else the half space (π/2). With both, the narrower.
 */
export function softboxBeamHalfRad(box: Softbox): number {
  const n = softboxBeamExponent(box)
  const beam = n > 1 ? Math.acos(Math.pow(BEAM_END_SHARE, 1 / n)) : Math.PI / 2
  return softboxGridCuts(box) ? Math.min(beam, softboxGridCutoffRad(box)) : beam
}

function smoothstep(lo: number, hi: number, x: number): number {
  const t = clamp((x - lo) / (hi - lo), 0, 1)
  return t * t * (3 - 2 * t)
}


/**
 * The intensity at angle θ from the box's axis relative to on-axis (luminance × the face's projected area; cosθ for a diffused face):
 * the base cosⁿθ (see `softboxBeamExponent`) times what the grid lets through. 0 behind the face; NaN reads as behind. A grid only removes light:
 * on-axis stays 1.
 */
export function softboxProfile(cosTheta: number, box: Softbox): number {
  return softboxProfileFor(box)(cosTheta)
}

/**
 * `softboxProfile` prepared for one box: its constants (the beam exponent, the grid's edge cosines, the spill) worked out once, for a
 * caller that reads the profile at many angles (the meter's face integral). The one formula: `softboxProfile` is this. What the grid lets
 * through at cosθ: 1 inside the cut-off, `1 − spillControl` outside, smoothstep (in cosθ) across the edge.
 */
export function softboxProfileFor(box: Softbox): (cosTheta: number) => number {
  const n = softboxBeamExponent(box)
  const grid = box.grid
  const spill = grid ? limited(box.spillControl, 0, 1) : 0
  const { outer, inner } = grid ? gridEdge(box) : { outer: 0, inner: 1 }
  return (cosTheta) => {
    if (!(cosTheta > 0)) return 0
    const c = Math.min(1, cosTheta)
    return Math.pow(c, n) * (grid ? 1 - spill + spill * smoothstep(outer, inner, c) : 1)
  }
}

const EDGE_SIMPSON_STEPS = 64

/**
 * The share of the base (post-diffusion) distribution's flux that the grid keeps: ∫ cosⁿθ·pass(θ) dω / ∫ cosⁿθ dω over the front
 * hemisphere; 1 without a grid. With dω = 2π d(cosθ) the full part is closed-form and only the soft edge is integrated numerically
 * (Simpson's rule; the edge is a few degrees wide, so the error is far below 1e-6).
 */
export function softboxGridShare(box: Softbox): number {
  if (!box.grid) return 1
  const n = softboxBeamExponent(box)
  const spill = limited(box.spillControl, 0, 1)
  const { outer, inner } = gridEdge(box)
  const step = (inner - outer) / EDGE_SIMPSON_STEPS
  let edge = 0
  for (let i = 0; i <= EDGE_SIMPSON_STEPS; i++) {
    const c = outer + i * step
    const weight = i === 0 || i === EDGE_SIMPSON_STEPS ? 1 : i % 2 === 1 ? 4 : 2
    edge += weight * Math.pow(c, n) * smoothstep(outer, inner, c)
  }
  edge *= step / 3
  // (n + 1) ∫₀¹ cⁿ·pass dc, with ∫₀¹ cⁿ dc = 1 / (n + 1).
  const inside = 1 - Math.pow(inner, n + 1) + (n + 1) * edge
  // min: with no spill control the sum is 1 up to rounding.
  return Math.min(1, 1 - spill + spill * inside)
}

/**
 * The share of the lamp's lumens leaving the front, in (0, 1]: interior × inner baffle × front diffusion × grid. The diffusion layers lose
 * their stops (see `diffusionStops`); the grid keeps `softboxGridShare` of what reaches it.
 */
export function softboxOutputFactor(box: Softbox): number {
  return interiorTransmission(box) * Math.pow(2, -diffusionStops(box)) * softboxGridShare(box)
}

/**
 * The face's on-axis luminance in nits for a lamp of `lumens` in the box: the one conversion from lumens to the face's brightness. Every
 * consumer (renderer, meter, bounce pass, plan) uses this, never `lumens × softboxOutputFactor / (π·A)`: that is right only for a
 * Lambertian face without a grid, and with a grid it would dim the axis by the grid's share as well as cutting the edges.
 *
 * The face (area A from `softboxFace`, so a less uniform box is smaller and brighter) has intensity I(θ) = L₀·A·profile(θ), where the
 * profile is the relative intensity cosⁿθ·pass(θ) (`softboxProfile`; on-axis 1). Its flux, L₀·A·∫ profile dω = L₀·A·2π·share / (n + 1),
 * must be the light leaving the box, lumens × `softboxOutputFactor` (which holds the grid's share), so
 * L₀ = lumens × outputFactor·(n + 1) / (2π·A·share). The grid's share cancels: a grid only removes light, the axis is unchanged. A
 * narrowed parabolic (n > 1) puts the same light into a narrower beam, so its axis is brighter. Bad lumens (negative, not finite) give 0.
 */
export function softboxOnAxisNits(lumens: number, box: Softbox): number {
  if (!(Number.isFinite(lumens) && lumens > 0)) return 0
  const { widthM, heightM } = softboxFace(box)
  return (lumens * softboxOutputFactor(box)) / (widthM * heightM * softboxRelativeFlux(box))
}

/**
 * ∫ profile dω over the front hemisphere (steradians): the face's flux per unit of on-axis intensity (L₀·A), 2π·share / (n + 1). π for a
 * diffused face without a grid (Lambertian); less with a grid; less again for a narrowed parabolic. See `softboxOnAxisNits`.
 */
export function softboxRelativeFlux(box: Softbox): number {
  return (2 * Math.PI * softboxGridShare(box)) / (softboxBeamExponent(box) + 1)
}

/**
 * The box's apparent size in degrees from `distanceM` away on its axis: 2·atan(max(faceW, faceH) / 2 / distance), using the effective
 * face. At distance 0 (or a bad distance) the face fills the view: 180°.
 */
export function apparentSizeDeg(box: Softbox, distanceM: number): number {
  if (!(distanceM > 0)) return 180
  const { widthM, heightM } = softboxFace(box)
  return (2 * Math.atan(Math.max(widthM, heightM) / 2 / distanceM) * 180) / Math.PI
}
