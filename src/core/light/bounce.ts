import type { Bounds, LightType, Vec3 } from '../schema/types';
import { gelledLightRgb, type Gel } from './gels';
import type { LinearRgb } from './kelvin';
import { luminanceOf } from './luminance';
import { spotCandela } from './photometry';
import { areaIntensityToward, emitterOf, type Emitter } from './emitter';
import type { Modifier } from './modifiers';
import { softboxGridCutoffRad, softboxOutputFactor } from './modifiers/softbox';

// One bounce of light, approximated (M3 Task 5c). The renderer has no global illumination: instead, this pass derives a small set of extra
// area lights from the scene's lights and surfaces. For each direct light and each surface that bounces, the illuminance at the surface's
// centre (one ray to it decides whether it is lit at all) makes the surface a Lambertian source of luminance E x reflectance / pi, in the
// light's colour times the surface's. Diffusion frames take the share of a light's beam they cover and give it out again as a large soft
// source, the frame's size, facing away from the light; the light keeps the rest. The strongest sources by flux are kept, frames first.
// Bounce sources cast no shadows (an area light cannot): light can leak through a wall from a bounce on its other side.
//
// Everything here is in world space, in metres, lux and nits. Pure: the engine gathers the input from the scene as it is drawn (so a drag in
// progress is seen) and turns the result into area lights. Never run per frame: only when the scene, or a drag preview, changes.

/** A rectangle in space: its centre, its unit normal, a unit axis along its width (perpendicular to the normal), its width and height. */
export type Rect3 = { centre: Vec3; normal: Vec3; xAxis: Vec3; width: number; height: number };

/** A direct light as the bounce pass sees it: where it is in the world and where it shines (its -Z), and its settings. */
export type BounceLight = {
  id: string;
  lightType: LightType;
  position: Vec3;
  /** The unit world direction it shines along (a spot's or soft box's -Z). A sun's is taken from its position (toward the origin). */
  direction: Vec3;
  /**
   * The unit world axis of the lamp's local +X (its width before a soft box's roll): a soft box's face turns with the lamp about its axis
   * (emitter.ts `faceAxes`). Absent: level (direction x world up).
   */
  xAxis?: Vec3;
  /** Lumens; lux for a sun. */
  intensity: number;
  colorKelvin: number;
  gel: Gel;
  coneDeg: number;
  penumbra: number;
  width: number;
  height: number;
  /** The lamp's modifier (a soft box: the light leaves through its face; see emitter.ts). */
  modifier: Modifier | null;
};

/**
 * A surface that bounces light: a rectangle (a face), lit on its normal's side only, or on either side when `twoSided` (a board, a plane),
 * of `reflectance` (0 to 1) in linear colour `color` (its hue: any brightness, the reflectance says how much it sends back). `nodeId` is the
 * node it belongs to (its own occluder is not in the way of the light reaching it); null for the floor.
 */
export type BounceSurface = Rect3 & { id: string; nodeId: string | null; twoSided: boolean; reflectance: number; color: LinearRgb };

/** An oriented box that stops light: its centre, three unit axes and its half sizes along them. */
export type Occluder = { nodeId: string; centre: Vec3; axes: readonly [Vec3, Vec3, Vec3]; half: Vec3 };

/** A diffusion frame: a rectangle that lets through `transmission` of the light it covers, spread out as a soft source. */
export type Diffuser = Rect3 & { id: string; nodeId: string; transmission: number };

/** The floor: what it reflects, and the scene's bounds (a patch is held inside them). `content` is the box of the scene's content (a sun lights the floor around it). */
export type BounceFloor = { reflectance: number; color: LinearRgb; bounds: Bounds; content: { min: Vec3; max: Vec3 } | null };

export type BounceInput = {
  lights: readonly BounceLight[];
  surfaces: readonly BounceSurface[];
  occluders: readonly Occluder[];
  frames: readonly Diffuser[];
  /** Null: no floor (nothing to bounce off it). */
  floor: BounceFloor | null;
  /** Whether surfaces bounce at all ("Bounce light"); frames diffuse either way. */
  bounce: boolean;
  /** How many sources are kept (the quality tier's `bounceSources`). */
  budget: number;
};

/**
 * A derived area light: a rectangle emitting from its `normal` side (toward where the light goes), of `luminance` nits in linear `color` (whose
 * Rec. 709 luminance is 1). `irradiance` is the illuminance (lux, through the light's gel) that made it, `flux` what ranks it (luminance x
 * area), `lightId` the direct light it comes from.
 */
export type BounceSource = Rect3 & { id: string; kind: 'bounce' | 'frame'; lightId: string; luminance: number; color: LinearRgb; irradiance: number; flux: number };

/** The sources kept (frames first, then bounces, each by flux), and the share of its output each diffused light keeps (absent: all of it). */
export type BounceResult = { sources: BounceSource[]; keep: Record<string, number> };

/** The Lit ground's linear albedo: a neutral mid grey, the photographers' 18% card (GroundPlane draws it; one value for both). */
export const GROUND_ALBEDO = 0.18;
/** The floor's reflectance and colour when the environment says nothing of it (it does not yet): the ground's, neutral. */
export const DEFAULT_FLOOR = Object.freeze({ reflectance: GROUND_ALBEDO, color: Object.freeze({ r: 1, g: 1, b: 1 }) });
/** How far in front of its surface a source is put (metres), so a face does not light itself (past a board's 1 cm half thickness too). */
export const SOURCE_OFFSET_M = 0.02;
/** How far a ray toward the sun is followed (metres). */
const SUN_RAY_M = 500;
/** A panel lights the floor as a spot of this half angle would (degrees): a broad pool. */
const SOFTBOX_FLOOR_HALF_DEG = 60;
/** The widest half angle a floor pool is sized with (degrees), so a pool aimed almost level stays finite. */
const MAX_POOL_HALF_DEG = 80;
/** A light aimed less steeply down than this (the downward part of its unit direction) lights the floor below it instead of along its axis. */
const MIN_DOWN = 0.05;
/** Along the floor a pool is longer by 1 / (the downward part), held to at most this many times its width. */
const MAX_POOL_STRETCH = 1 / 0.3;
/** The patch a sun lights reaches this far past the scene's content on each side (metres); a sun over an empty scene lights this much around the origin. */
const SUN_PATCH_MARGIN_M = 1;
const EMPTY_SUN_PATCH_HALF_M = 2;
/** Samples of a beam when measuring a frame's coverage: rings (in solid angle) and sectors. Even sectors make a frame edge through the axis exact. */
const COVERAGE_RINGS = 24;
const COVERAGE_SECTORS = 64;
/** A frame smaller than the beam is sampled as this many cells along each side. */
const FRAME_CELLS = 24;
const EPS = 1e-9;

// ---- Vectors ----

const add = (a: Vec3, b: Vec3): Vec3 => ({ x: a.x + b.x, y: a.y + b.y, z: a.z + b.z });
const sub = (a: Vec3, b: Vec3): Vec3 => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
// Adding 0 keeps a zero a plain zero (never -0), so results compare equal to written-out vectors.
const scale = (a: Vec3, s: number): Vec3 => ({ x: a.x * s + 0, y: a.y * s + 0, z: a.z * s + 0 });
const dot = (a: Vec3, b: Vec3): number => a.x * b.x + a.y * b.y + a.z * b.z;
const cross = (a: Vec3, b: Vec3): Vec3 => ({ x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x });
const length = (a: Vec3): number => Math.hypot(a.x, a.y, a.z);
function normalise(a: Vec3): Vec3 {
  const l = length(a);
  return l > EPS ? scale(a, 1 / l) : { x: 0, y: 0, z: 0 };
}
const finite = (v: Vec3) => Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.z);

/** A rectangle's second axis (along its height): normal x xAxis. */
export function rectYAxis(r: Rect3): Vec3 {
  return cross(r.normal, r.xAxis);
}

// ---- Light ----

/** The unit direction a sun's light travels: from where it stands toward the origin, or straight down from the origin. */
export function sunTravel(position: Vec3): Vec3 {
  return length(position) < 1e-6 ? { x: 0, y: -1, z: 0 } : normalise(scale(position, -1));
}

/** The light's linear colour through its gel: luminance 1 without a gel, the gel's output factor with one. */
export function bounceLightColour(light: Pick<BounceLight, 'colorKelvin' | 'gel'>): LinearRgb {
  return gelledLightRgb(light.colorKelvin, light.gel);
}

/** three.js's spot fall-off: full inside half x (1 - penumbra), smoothstep to 0 at the half angle (as photometry.ts integrates it). */
function spotProfile(cosTheta: number, coneDeg: number, penumbra: number): number {
  const half = (Math.min(160, Math.max(2, coneDeg)) * Math.PI) / 360;
  const coneCos = Math.cos(half);
  const penumbraCos = Math.cos(half * (1 - Math.min(1, Math.max(0, penumbra))));
  if (cosTheta >= penumbraCos) return 1;
  if (cosTheta <= coneCos) return 0;
  const t = (cosTheta - coneCos) / (penumbraCos - coneCos);
  return t * t * (3 - 2 * t);
}

/**
 * The light's luminous intensity (candela, before its gel) toward unit direction `toward` (from the light), from its emitter (emitter.ts): a
 * spot's on-axis candela times its fall-off (a bare monolight shines as one), a point light's candela, an area (a panel, a soft box's face)
 * as its luminance x area x its profile off its axis (a panel's the cosine; a box's narrowed or cut by a grid), nothing behind.
 */
function candelaToward(light: BounceLight, e: Emitter, toward: Vec3): number {
  switch (e.kind) {
    case 'spot':
      return e.candela * spotProfile(dot(normalise(light.direction), toward), e.coneDeg, e.penumbra);
    case 'point':
      return e.candela;
    case 'area':
      return areaIntensityToward(e, dot(normalise(light.direction), toward));
    case 'sun':
      return 0;
  }
}

/**
 * The illuminance (lux, before the light's gel) the light gives a point with unit normal `normal`, ignoring what is in the way: a sun's lux
 * times the cosine at the surface; any other light's intensity toward the point times the cosine over the distance squared. Zero for a
 * surface facing away. Also the unit direction from the point toward the light, and the distance to it (a sun's ray length).
 */
export function illuminanceAt(light: BounceLight, point: Vec3, normal: Vec3): { lux: number; toLight: Vec3; distance: number } {
  const e = emitterOf(light);
  if (e.kind === 'sun') {
    const toLight = scale(sunTravel(light.position), -1);
    const cos = dot(normal, toLight);
    return { lux: cos > 0 && light.intensity > 0 ? light.intensity * cos : 0, toLight, distance: SUN_RAY_M };
  }
  const d = sub(light.position, point);
  const distance = length(d);
  if (!(distance > 1e-6)) return { lux: 0, toLight: normal, distance: 0 };
  const toLight = scale(d, 1 / distance);
  const cos = dot(normal, toLight);
  if (!(cos > 0)) return { lux: 0, toLight, distance };
  const lux = (candelaToward(light, e, scale(toLight, -1)) * cos) / (distance * distance);
  return { lux: Number.isFinite(lux) && lux > 0 ? lux : 0, toLight, distance };
}

// ---- Visibility ----

/** Where a ray from `origin` along unit `dir` enters an oriented box (its distance), or null when it misses it within `maxT`. */
function rayEntersBox(origin: Vec3, dir: Vec3, maxT: number, box: Occluder): number | null {
  let tMin = -Infinity;
  let tMax = Infinity;
  const rel = sub(origin, box.centre);
  const halves = [box.half.x, box.half.y, box.half.z];
  for (let i = 0; i < 3; i++) {
    const axis = box.axes[i]!;
    const h = Math.max(0, halves[i]!);
    const o = dot(rel, axis);
    const d = dot(dir, axis);
    if (Math.abs(d) < 1e-12) {
      if (o < -h || o > h) return null;
      continue;
    }
    let t1 = (-h - o) / d;
    let t2 = (h - o) / d;
    if (t1 > t2) [t1, t2] = [t2, t1];
    tMin = Math.max(tMin, t1);
    tMax = Math.min(tMax, t2);
    if (tMin > tMax) return null;
  }
  if (tMax < 0 || tMin > maxT) return null;
  return Math.max(0, tMin);
}

/**
 * Whether anything stops light on the straight line from `from` to `to` (a coarse test against the occluders' boxes), leaving out the
 * boxes of `ignore` (the lit surface's own node, the light's). Touching the far end does not count.
 */
export function blocked(from: Vec3, to: Vec3, occluders: readonly Occluder[], ignore: ReadonlySet<string> = new Set()): boolean {
  const d = sub(to, from);
  const distance = length(d);
  if (!(distance > 1e-6)) return false;
  const dir = scale(d, 1 / distance);
  const end = distance - 1e-4;
  for (const o of occluders) {
    if (ignore.has(o.nodeId)) continue;
    // A box the line starts inside (a light inside an object) is not in its way: the object is lit from within.
    const inside = rayEntersBox(from, dir, end, o);
    if (inside !== null && inside > 1e-4) return true;
  }
  return false;
}

/**
 * The illuminance a light gives a point on a surface, with what is in the way: 0 when the line from the light to the point (just in front
 * of the surface) is blocked.
 */
function visibleIlluminance(light: BounceLight, point: Vec3, normal: Vec3, occluders: readonly Occluder[], ignore: ReadonlySet<string>): number {
  const e = illuminanceAt(light, point, normal);
  if (e.lux <= 0) return 0;
  const front = add(point, scale(normal, 1e-3));
  const from = isSun(light) ? add(front, scale(e.toLight, e.distance)) : light.position;
  return blocked(from, front, occluders, ignore) ? 0 : e.lux;
}

// ---- Colour ----

/** A colour scaled to Rec. 709 luminance 1 (its hue); white for a colour with no luminance. */
export function hueOf(c: LinearRgb): LinearRgb {
  const y = luminanceOf(c.r, c.g, c.b);
  return y > 0 ? { r: c.r / y, g: c.g / y, b: c.b / y } : { r: 1, g: 1, b: 1 };
}

const multiply = (a: LinearRgb, b: LinearRgb): LinearRgb => ({ r: a.r * b.r, g: a.g * b.g, b: a.b * b.b });

/**
 * A Lambertian source lit with `lux` (before the gel) by a light of colour `light` (through its gel), reflecting `reflectance` in colour
 * `surface`: its luminance E x reflectance / pi times what the gel and the surface's hue together let through, and its colour (luminance 1).
 */
function lambertian(lux: number, reflectance: number, light: LinearRgb, surface: LinearRgb): { luminance: number; color: LinearRgb } {
  const product = multiply(light, hueOf(surface));
  const through = luminanceOf(product.r, product.g, product.b);
  return { luminance: ((lux * Math.max(0, reflectance)) / Math.PI) * through, color: hueOf(product) };
}

// ---- The floor ----

/** The axis-aligned box of the floor inside the bounds (x and z). */
const boundsBox = (b: Bounds) => ({ minX: -b.width / 2, maxX: b.width / 2, minZ: -b.depth / 2, maxZ: b.depth / 2 });

/**
 * The patch of floor a light lights, as an axis-aligned rectangle held inside the bounds, or null when none (aimed away from the floor, a
 * light under it, or a patch wholly outside the bounds). A spot or soft box: where its axis meets the floor, as wide as its beam there and
 * longer along the floor as it slants; aimed level or up, the floor below it as for a bulb. A bulb: the floor below it, twice its height
 * across. A sun: the floor around the scene's content.
 */
export function floorPatch(light: BounceLight, floor: BounceFloor): Rect3 | null {
  const b = boundsBox(floor.bounds);
  let box: { minX: number; maxX: number; minZ: number; maxZ: number };
  const e = emitterOf(light);
  if (e.kind === 'sun') {
    const c = floor.content;
    box = c
      ? { minX: c.min.x - SUN_PATCH_MARGIN_M, maxX: c.max.x + SUN_PATCH_MARGIN_M, minZ: c.min.z - SUN_PATCH_MARGIN_M, maxZ: c.max.z + SUN_PATCH_MARGIN_M }
      : { minX: -EMPTY_SUN_PATCH_HALF_M, maxX: EMPTY_SUN_PATCH_HALF_M, minZ: -EMPTY_SUN_PATCH_HALF_M, maxZ: EMPTY_SUN_PATCH_HALF_M };
  } else {
    const p = light.position;
    if (!(p.y > 0)) return null;
    const d = normalise(light.direction);
    const aimed = e.kind !== 'point' && -d.y >= MIN_DOWN;
    if (aimed) {
      const t = p.y / -d.y;
      const centre = add(p, scale(d, t));
      const halfDeg = Math.min(MAX_POOL_HALF_DEG, e.kind === 'spot' ? e.coneDeg / 2 : SOFTBOX_FLOOR_HALF_DEG);
      const across = t * Math.tan((halfDeg * Math.PI) / 180);
      const along = across * Math.min(MAX_POOL_STRETCH, 1 / -d.y);
      // The pool, an ellipse along its slant, and the box around it.
      const flat = Math.hypot(d.x, d.z);
      const ax = flat > 1e-6 ? d.x / flat : 1;
      const az = flat > 1e-6 ? d.z / flat : 0;
      const ex = Math.hypot(ax * along, az * across);
      const ez = Math.hypot(az * along, ax * across);
      box = { minX: centre.x - ex, maxX: centre.x + ex, minZ: centre.z - ez, maxZ: centre.z + ez };
    } else {
      const r = p.y;
      box = { minX: p.x - r, maxX: p.x + r, minZ: p.z - r, maxZ: p.z + r };
    }
  }
  const minX = Math.max(box.minX, b.minX);
  const maxX = Math.min(box.maxX, b.maxX);
  const minZ = Math.max(box.minZ, b.minZ);
  const maxZ = Math.min(box.maxZ, b.maxZ);
  if (!(maxX - minX > 1e-3 && maxZ - minZ > 1e-3)) return null;
  return { centre: { x: (minX + maxX) / 2, y: 0, z: (minZ + maxZ) / 2 }, normal: { x: 0, y: 1, z: 0 }, xAxis: { x: 1, y: 0, z: 0 }, width: maxX - minX, height: maxZ - minZ };
}

/** Whether the light is a sun (its light comes from far away along `sunTravel`, not from its position). */
const isSun = (light: BounceLight) => emitterOf(light).kind === 'sun';

/**
 * A light's whole output (lumens; not a sun's): the lamp's lumens, or, through a soft box, the light leaving its face (the lamp's lumens x
 * `softboxOutputFactor`). Negative and non-finite read as 0.
 */
export function lumensOf(light: BounceLight): number {
  const lm = Number.isFinite(light.intensity) && light.intensity > 0 ? light.intensity : 0;
  const e = emitterOf(light);
  return e.kind === 'area' && e.box ? lm * softboxOutputFactor(e.box) : lm;
}

/** The flux a light sends out (lumens) into the beam that lands on the floor: a spot's and an area's all, a bulb's lower half. */
function beamFlux(light: BounceLight): number {
  const kind = emitterOf(light).kind;
  if (kind === 'sun') return Infinity;
  return kind === 'point' ? lumensOf(light) / 2 : lumensOf(light);
}

// ---- Diffusion frames ----

/** Where a ray from `origin` along unit `dir` crosses a rectangle (inside it, ahead of the origin), as true or false. */
function rayHitsRect(origin: Vec3, dir: Vec3, r: Rect3): boolean {
  const denom = dot(dir, r.normal);
  if (Math.abs(denom) < 1e-12) return false;
  const t = dot(sub(r.centre, origin), r.normal) / denom;
  if (!(t > 0)) return false;
  const hit = sub(add(origin, scale(dir, t)), r.centre);
  return Math.abs(dot(hit, r.xAxis)) <= r.width / 2 && Math.abs(dot(hit, rectYAxis(r))) <= r.height / 2;
}

/** The solid angle (steradians) a rectangle subtends at a point (Van Oosterom and Strackee, over its two triangles). */
export function rectSolidAngle(point: Vec3, r: Rect3): number {
  const x = scale(r.xAxis, r.width / 2);
  const y = scale(rectYAxis(r), r.height / 2);
  const corners = [sub(sub(r.centre, x), y), sub(add(r.centre, x), y), add(add(r.centre, x), y), add(sub(r.centre, x), y)].map((c) => sub(c, point));
  const tri = (a: Vec3, b: Vec3, c: Vec3) => {
    const la = length(a);
    const lb = length(b);
    const lc = length(c);
    const num = dot(a, cross(b, c));
    const den = la * lb * lc + dot(a, b) * lc + dot(a, c) * lb + dot(b, c) * la;
    return 2 * Math.atan2(Math.abs(num), den);
  };
  const omega = tri(corners[0]!, corners[1]!, corners[2]!) + tri(corners[0]!, corners[2]!, corners[3]!);
  return Number.isFinite(omega) ? Math.abs(omega) : 0;
}

/** Two unit vectors perpendicular to unit `d` and to each other. */
function basisAround(d: Vec3): [Vec3, Vec3] {
  const helper = Math.abs(d.y) < 0.9 ? { x: 0, y: 1, z: 0 } : { x: 1, y: 0, z: 0 };
  const u = normalise(cross(helper, d));
  return [u, cross(d, u)];
}

/**
 * The fraction (0 to 1) of a light's beam that passes through a frame. A spot: the share of its beam, weighted by its fall-off, that crosses
 * the frame's rectangle (its cross-section at the frame's distance that the frame covers); an area (a panel, a soft box's face) likewise over
 * the half space in front of it, weighted by its profile (as from a point at its centre: Lambertian for a panel, a box's narrowed or cut by
 * its grid). A bulb: the frame's solid angle as a share of the whole sphere. A sun: 1 when the frame faces it (it
 * covers all of the sunlight it blocks). The beam is sampled by direction (rings of equal solid angle), or, for a frame that subtends less
 * than the beam (where those samples would be too sparse), the frame by area (a 24 x 24 grid of cells, each weighted by its solid angle).
 */
export function frameCoverage(light: BounceLight, frame: Rect3): number {
  // The beam's shape does not depend on its output: measured at 1 lumen (so a light at 0 still has a shape).
  const unit = { ...light, intensity: 1 };
  const e = emitterOf(unit);
  if (e.kind === 'sun') return dot(frame.normal, sunTravel(light.position)) !== 0 ? 1 : 0;
  // A bulb shines all round: a frame takes the share of the whole sphere it subtends.
  if (e.kind === 'point') return Math.min(1, rectSolidAngle(light.position, frame) / (4 * Math.PI));
  const axis = normalise(light.direction);
  if (length(axis) === 0) return 0;
  const onAxis = e.kind === 'spot' ? e.candela : areaIntensityToward(e, 1);
  if (!(onAxis > 0)) return 0;
  const weightOf = (cosT: number) => (e.kind === 'spot' ? spotProfile(cosT, e.coneDeg, e.penumbra) : areaIntensityToward(e, cosT) / onAxis);
  // The beam's weighted solid angle: its lumens over its on-axis candela (a spot's as photometry.ts integrates it, a Lambertian half
  // space's pi, a soft box's through its profile).
  const beam = lumensOf(unit) / onAxis;
  if (rectSolidAngle(light.position, frame) < beam) {
    const y = rectYAxis(frame);
    const cell = area(frame) / (FRAME_CELLS * FRAME_CELLS);
    let covered = 0;
    for (let i = 0; i < FRAME_CELLS; i++) {
      for (let j = 0; j < FRAME_CELLS; j++) {
        const p = add(frame.centre, add(scale(frame.xAxis, ((i + 0.5) / FRAME_CELLS - 0.5) * frame.width), scale(y, ((j + 0.5) / FRAME_CELLS - 0.5) * frame.height)));
        const d = sub(p, light.position);
        const r = length(d);
        if (!(r > 1e-6)) continue;
        const dir = scale(d, 1 / r);
        covered += (weightOf(dot(dir, axis)) * cell * Math.abs(dot(dir, frame.normal))) / (r * r);
      }
    }
    return Math.min(1, covered / beam);
  }
  const [u, v] = basisAround(axis);
  const halfRad = beamHalfRad(e);
  const cosHalf = Math.cos(halfRad);
  let covered = 0;
  let total = 0;
  for (let i = 0; i < COVERAGE_RINGS; i++) {
    // Rings of equal solid angle: cos(theta) evenly spaced from 1 to cos(half).
    const cosT = 1 - ((1 - cosHalf) * (i + 0.5)) / COVERAGE_RINGS;
    const sinT = Math.sqrt(Math.max(0, 1 - cosT * cosT));
    const weight = weightOf(cosT);
    if (weight <= 0) continue;
    for (let j = 0; j < COVERAGE_SECTORS; j++) {
      const phi = (2 * Math.PI * (j + 0.5)) / COVERAGE_SECTORS;
      const dir = add(scale(axis, cosT), add(scale(u, sinT * Math.cos(phi)), scale(v, sinT * Math.sin(phi))));
      total += weight;
      if (rayHitsRect(light.position, dir, frame)) covered += weight;
    }
  }
  return total > 0 ? covered / total : 0;
}

/**
 * The half angle (radians) past which a beam gives no light: a spot's half cone; a soft box's grid's outer edge when it lets no spill
 * through; else the half space.
 */
function beamHalfRad(e: Extract<Emitter, { kind: 'spot' | 'area' }>): number {
  if (e.kind === 'spot') return (Math.min(160, Math.max(2, e.coneDeg)) * Math.PI) / 360;
  if (e.box?.grid && e.box.spillControl >= 1) return Math.min(Math.PI / 2, softboxGridCutoffRad(e.box));
  return Math.PI / 2;
}

// ---- The pass ----

/** The side of a rectangle that faces `toward` (a direction from its centre): its normal, or the normal reversed. */
const sideToward = (normal: Vec3, toward: Vec3): Vec3 => (dot(normal, toward) >= 0 ? normal : scale(normal, -1));

function offset(r: Rect3, normal: Vec3): Rect3 {
  return { centre: add(r.centre, scale(normal, SOURCE_OFFSET_M)), normal, xAxis: r.xAxis, width: r.width, height: r.height };
}

const area = (r: Rect3) => r.width * r.height;
const usable = (r: Rect3) => finite(r.centre) && finite(r.normal) && finite(r.xAxis) && r.width > 0 && r.height > 0 && Number.isFinite(r.width) && Number.isFinite(r.height);

/** A floor patch's illuminance: the mean over a 3 x 3 grid of points across it (at the middles of its ninths), each 0 where its ray is blocked. */
export function floorIlluminance(light: BounceLight, patch: Rect3, occluders: readonly Occluder[], ignore: ReadonlySet<string>): number {
  const y = rectYAxis(patch);
  let sum = 0;
  for (const u of [-1 / 3, 0, 1 / 3]) {
    for (const v of [-1 / 3, 0, 1 / 3]) {
      const p = add(patch.centre, add(scale(patch.xAxis, u * patch.width), scale(y, v * patch.height)));
      sum += visibleIlluminance(light, p, patch.normal, occluders, ignore);
    }
  }
  return sum / 9;
}

/**
 * The bounce pass (see the top of this file): every candidate source from every enabled direct light, ranked and cut to the budget, and the
 * share of its output each light passing through a frame keeps.
 */
export function computeBounce(input: BounceInput): BounceResult {
  const budget = Math.max(0, Math.floor(input.budget));
  const lights = input.lights.filter((l) => l.intensity > 0 && finite(l.position));
  // 1. Every frame source, with the share of its light's output it takes.
  const candidates: { source: BounceSource; share: number }[] = [];
  for (const light of lights) {
    const colour = bounceLightColour(light);
    const sun = isSun(light);
    const towardLight = (p: Vec3) => (sun ? scale(sunTravel(light.position), -1) : sub(light.position, p));
    for (const frame of input.frames) {
      if (!usable(frame)) continue;
      const f = frameCoverage(light, frame);
      if (!(f > 0)) continue;
      const facing = sideToward(frame.normal, towardLight(frame.centre));
      if (!sun && blocked(light.position, add(frame.centre, scale(facing, 1e-3)), input.occluders, new Set([light.id, frame.nodeId]))) continue;
      // The illuminance on the frame: the share of the light's output it covers spread over it (its mean; a narrow beam lights only part of a
      // large frame); a sun's lux times the cosine there, when nothing is in the way.
      const lux = sun ? visibleIlluminance(light, frame.centre, facing, input.occluders, new Set([light.id, frame.nodeId])) : (f * lumensOf(light)) / area(frame);
      if (!(lux > 0)) continue;
      const through = luminanceOf(colour.r, colour.g, colour.b);
      const luminance = ((lux * frame.transmission) / Math.PI) * through;
      if (!(luminance > 0)) continue;
      const source: BounceSource = { ...offset(frame, scale(facing, -1)), id: `${frame.id}:${light.id}`, kind: 'frame', lightId: light.id, luminance, color: hueOf(colour), irradiance: lux * through, flux: luminance * area(frame) };
      // A sun is not dimmed: a frame shades only what is under it.
      candidates.push({ source, share: sun ? 0 : f });
    }
  }
  // 2. Frames are kept first: those within the budget. Only a frame source that is kept takes its share of its light's output.
  const byFlux = (a: BounceSource, b: BounceSource) => b.flux - a.flux || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  candidates.sort((a, b) => byFlux(a.source, b.source));
  const frames = candidates.slice(0, budget);
  const keep: Record<string, number> = {};
  for (const { source, share } of frames) if (share > 0) keep[source.lightId] = Math.max(0, (keep[source.lightId] ?? 1) * (1 - share));
  // 3. The bounces, from what each light keeps.
  const bounceSources: BounceSource[] = [];
  for (const light of lights) {
    const kept = Object.hasOwn(keep, light.id) ? keep[light.id]! : 1;
    if (!input.bounce || kept <= 0) continue;
    const colour = bounceLightColour(light);
    const sun = isSun(light);
    const ignoreLight = new Set([light.id]);
    const surfaces: BounceSurface[] = [...input.surfaces];
    const patch = input.floor ? floorPatch(light, input.floor) : null;
    if (patch && input.floor) surfaces.push({ ...patch, id: 'floor', nodeId: null, twoSided: false, reflectance: input.floor.reflectance, color: input.floor.color });
    for (const s of surfaces) {
      if (!usable(s)) continue;
      const toward = sun ? scale(sunTravel(light.position), -1) : sub(light.position, s.centre);
      const facing = s.twoSided ? sideToward(s.normal, toward) : s.normal;
      if (!(dot(facing, toward) > 0)) continue;
      const ignore = s.nodeId === null ? ignoreLight : new Set([light.id, s.nodeId]);
      // A floor patch is centred where the light is aimed, which is mostly under the subject it is aimed at: its light is the mean of a 3 x 3
      // grid of points over it, each with its own ray, so a subject shades only its part. Any other surface: one ray, to its centre.
      let lux = (s.nodeId === null ? floorIlluminance(light, s, input.occluders, ignore) : visibleIlluminance(light, s.centre, facing, input.occluders, ignore)) * kept;
      if (!(lux > 0)) continue;
      // A floor patch holds no more light than the beam brings it.
      if (s.nodeId === null) lux = Math.min(lux, (kept * beamFlux(light)) / area(s));
      const { luminance, color } = lambertian(lux, s.reflectance, colour, s.color);
      if (!(luminance > 0)) continue;
      bounceSources.push({ ...offset(s, facing), id: `${s.id}:${light.id}`, kind: 'bounce', lightId: light.id, luminance, color, irradiance: lux * luminanceOf(colour.r, colour.g, colour.b), flux: luminance * area(s) });
    }
  }
  bounceSources.sort(byFlux);
  return { sources: [...frames.map((c) => c.source), ...bounceSources].slice(0, budget), keep };
}

// ---- A frame's shadow (M3 Task 5c fix round 1, ruling B) ----

/** The share of a frame source's light given to its shadow-casting spot; the area light keeps the rest. */
export const FRAME_SPOT_SHARE = 0.6;
/**
 * The frame spot's cone: 120 degrees, fading over all of it (a soft, wide source), and its shadow map: small, since a frame's shadow is soft
 * (its penumbra is the frame's, src/engine/pcss.ts) and a small map's texels cover more of it within the filter's reach.
 */
const FRAME_SPOT_CONE_DEG = 120;
const FRAME_SPOT_PENUMBRA = 1;
export const FRAME_SPOT_MAP_SIZE = 256;

/**
 * A shadow-casting soft spot light at a frame: where it stands and shines, its on-axis candela, cone and colour, and its shadow's source:
 * the frame's two sides (`widthM` along `xAxis`, `heightM`: each casts its own penumbra along its own axis) and how far ahead of the spot the
 * cloth is (`faceOffsetM`), the plane its penumbra is measured from (src/engine/pcss.ts).
 */
export type FrameSpot = { id: string; lightId: string; position: Vec3; direction: Vec3; candela: number; coneDeg: number; penumbra: number; color: LinearRgb; widthM: number; heightM: number; xAxis: Vec3; faceOffsetM: number; mapSize: number };

/**
 * A light behind a frame keeps a soft shadow: the strongest `count` frame sources (they come first in `sources`) each also become a spot light
 * behind the frame (where its cone just meets the frame's edges), shining the way the frame does over a wide soft cone, casting a shadow as soft as the frame's size makes it. The spot
 * takes FRAME_SPOT_SHARE of the frame's flux (pi L A) and the frame's area light the rest, so the total is the frame's.
 */
export function withFrameShadows(sources: readonly BounceSource[], count: number): { sources: BounceSource[]; spots: FrameSpot[] } {
  const spots: FrameSpot[] = [];
  const out = sources.map((s) => {
    if (s.kind !== 'frame' || spots.length >= Math.max(0, Math.floor(count))) return s;
    const flux = FRAME_SPOT_SHARE * Math.PI * s.luminance * s.width * s.height;
    const side = Math.max(s.width, s.height);
    const behind = side / 2 / Math.tan((FRAME_SPOT_CONE_DEG * Math.PI) / 360);
    spots.push({
      id: s.id,
      lightId: s.lightId,
      // Behind the frame, on the light's side, as far as puts the frame's edges on its cone: its light, spread from there, comes through the
      // frame as the frame's does, and does not grow without limit close to the frame as a point at the cloth's centre would.
      position: sub(s.centre, scale(s.normal, behind)),
      direction: { ...s.normal },
      candela: spotCandela(flux, FRAME_SPOT_CONE_DEG, FRAME_SPOT_PENUMBRA),
      coneDeg: FRAME_SPOT_CONE_DEG,
      penumbra: FRAME_SPOT_PENUMBRA,
      color: { ...s.color },
      widthM: s.width,
      heightM: s.height,
      xAxis: { ...s.xAxis },
      faceOffsetM: behind,
      mapSize: FRAME_SPOT_MAP_SIZE,
    });
    return { ...s, luminance: s.luminance * (1 - FRAME_SPOT_SHARE), flux: s.flux * (1 - FRAME_SPOT_SHARE) };
  });
  return { sources: out, spots };
}
