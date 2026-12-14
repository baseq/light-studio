import type { LightNode, Vec3 } from '../schema/types';
import { MODIFIER_LAMPS } from '../schema/types';
import { softboxFace, softboxOnAxisNits, softboxProfile, softboxProfileFor, softboxRelativeFlux, type Softbox } from './modifiers/softbox';
import { pointCandela, softboxNits, spotCandela } from './photometry';

// What a light sends out, as every consumer sees it (design: docs/superpowers/specs/2026-12-11-light-modifiers-softbox-design.md,
// "Simulation" and "Meter, bounce, plan"): the one place that turns a lamp and its modifier into an emitter. The meter (meter.ts) and the
// bounce pass (bounce.ts) branch on the emitter's kind, never on the light's type, so a soft box fitted to a lamp is seen the same everywhere.

/**
 * A light's emitter. A sun: its lux. A bulb: a point of `candela` in every direction. A spot (a bare spot or monolight): its on-axis candela,
 * cone and edge. An area: a rectangle `widthM` x `heightM` rolled `rollRad` about its axis, of on-axis luminance `nits`; `box` is the soft
 * box it is the face of (its profile, see `areaIntensityToward`), null for a panel (Lambertian); `sourceSizeM` its larger side (the size a
 * shadow's blur is measured with).
 */
export type Emitter =
  | { kind: 'sun'; lux: number }
  | { kind: 'point'; candela: number }
  | { kind: 'spot'; candela: number; coneDeg: number; penumbra: number }
  | { kind: 'area'; widthM: number; heightM: number; rollRad: number; nits: number; box: Softbox | null; sourceSizeM: number };

export type AreaEmitter = Extract<Emitter, { kind: 'area' }>;

export type EmitterLight = Pick<LightNode, 'lightType' | 'intensity' | 'coneDeg' | 'penumbra' | 'width' | 'height' | 'modifier'>;

/** A panel's sides (metres) are held to this range, as photometry.ts holds them. */
const PANEL_MIN_M = 0.05;
const PANEL_MAX_M = 10;
const side = (v: number) => (Number.isNaN(v) ? PANEL_MIN_M : Math.min(PANEL_MAX_M, Math.max(PANEL_MIN_M, v)));

/** The soft box a light shines through: its modifier, when it is a soft box, turned on, on a lamp that can hold one; else null. */
export function activeSoftbox(light: Pick<LightNode, 'lightType' | 'modifier'>): Softbox | null {
  const m = light.modifier;
  return m && m.kind === 'softbox' && m.enabled && MODIFIER_LAMPS.includes(light.lightType) ? m : null;
}

/**
 * The light's emitter. A sun is a sun, a bulb a point. A spot or monolight without a soft box turned on is a spot of its cone (a monolight's
 * reflector). A panel is an area of its width and height, Lambertian, of `softboxNits`. A spot or monolight with a soft box turned on is the
 * box's effective face (`softboxFace`), of the face's on-axis luminance (`softboxOnAxisNits`: the box's output, its grid and a narrowed
 * parabolic's beam all accounted for); the lamp's own cone is then not used.
 */
export function emitterOf(light: EmitterLight): Emitter {
  const box = activeSoftbox(light);
  if (box) {
    const face = softboxFace(box);
    return { kind: 'area', widthM: face.widthM, heightM: face.heightM, rollRad: face.rollRad, nits: softboxOnAxisNits(light.intensity, box), box, sourceSizeM: Math.max(face.widthM, face.heightM) };
  }
  switch (light.lightType) {
    case 'sun':
      return { kind: 'sun', lux: light.intensity };
    case 'point':
      return { kind: 'point', candela: pointCandela(light.intensity) };
    case 'spot':
    case 'mono':
      return { kind: 'spot', candela: spotCandela(light.intensity, light.coneDeg, light.penumbra), coneDeg: light.coneDeg, penumbra: light.penumbra };
    case 'panel': {
      const w = side(light.width);
      const h = side(light.height);
      return { kind: 'area', widthM: w, heightM: h, rollRad: 0, nits: softboxNits(light.intensity, w, h), box: null, sourceSizeM: Math.max(w, h) };
    }
  }
}

/**
 * An area's lux at a point on its axis `distanceM` away, facing it: a Lambertian rectangle of luminance L, the sum of its four quarters
 * from the foot of the normal, each (L / 2)(x/√(1+x²) atan(y/√(1+x²)) + y/√(1+y²) atan(x/√(1+y²))) with x, y its sides over the distance.
 * The point formula over-reads a large face up close (2 x 2 m at 1 m: 4 L against 1.74 L). L is the face's on-axis luminance. 0 at no
 * distance or a bad one.
 */
export function areaLuxOnAxis(e: AreaEmitter, distanceM: number): number {
  if (!(distanceM > 0)) return 0;
  const x = e.widthM / 2 / distanceM;
  const y = e.heightM / 2 / distanceM;
  const rx = Math.sqrt(1 + x * x);
  const ry = Math.sqrt(1 + y * y);
  const quarter = (x / rx) * Math.atan(y / rx) + (y / ry) * Math.atan(x / ry);
  const lux = 2 * e.nits * quarter;
  return Number.isFinite(lux) && lux > 0 ? lux : 0;
}

/**
 * An area's luminous intensity (candela) toward a direction at `cosTheta` from its axis: its on-axis intensity (luminance x area) times the
 * cosine for a panel (Lambertian), or times the box's profile (`softboxProfile`: the cosine, narrowed by a bare parabolic, cut by a grid).
 * Nothing behind the face.
 */
export function areaIntensityToward(e: AreaEmitter, cosTheta: number): number {
  const onAxis = e.nits * e.widthM * e.heightM;
  return onAxis * (e.box ? softboxProfile(cosTheta, e.box) : cosTheta > 0 ? Math.min(1, cosTheta) : 0);
}

/**
 * An area's flux (lumens): its on-axis intensity (luminance x area) times its profile integrated over the front hemisphere. π·nits·A for a
 * panel or a diffused box without a grid (Lambertian); for any box, the light leaving it (lumens x `softboxOutputFactor`), which a grid or a
 * narrowed parabolic makes less than π·nits·A.
 */
export function areaFlux(e: AreaEmitter): number {
  return e.nits * e.widthM * e.heightM * (e.box ? softboxRelativeFlux(e.box) : Math.PI);
}

/** Where a face is and how it is turned: its centre, the unit direction it shines along, and (optional) the unit axis along its width before its roll. */
export type FacePose = { position: Vec3; direction: Vec3; xAxis?: Vec3 };

/**
 * Cells along each side of the face when `areaIlluminanceAt` integrates it: 64 x 64 (4096). Converged for the meter's range: a bare
 * 90 x 120 cm face 0.5 m away on its axis is within 0.1% of the closed form (`areaLuxOnAxis`), and a 20 degree grid's soft edge (8 degrees
 * wide) spans several cells from 0.5 m. The midpoint rule's error falls as 1 / cells²; the cost is one profile per cell.
 */
export const FACE_CELLS = 64;

const dot3 = (a: Vec3, b: Vec3) => a.x * b.x + a.y * b.y + a.z * b.z;
const cross3 = (a: Vec3, b: Vec3): Vec3 => ({ x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x });
function unit3(a: Vec3): Vec3 | null {
  const l = Math.hypot(a.x, a.y, a.z);
  return l > 1e-12 && Number.isFinite(l) ? { x: a.x / l, y: a.y / l, z: a.z / l } : null;
}

/**
 * The face's two in-plane unit axes (along its width, along its height), for a face shining along the unit vector `n`. Its width axis before the roll is `pose.xAxis` when given (made
 * perpendicular to the direction), else level: direction x world up, as three.js's lookAt turns an aimed object (world X when it shines
 * straight up or down). The roll turns both about the direction by `rollRad`. The meter passes the lamp's own +X as `xAxis`, and the
 * renderer rolls the face about the lamp's -Z from its +X (src/engine/LightObject.tsx, `FaceFramed`), so the two agree for a rolled,
 * non-square face, and the face turns with the lamp.
 */
export function faceAxes(n: Vec3, rollRad: number, xAxis?: Vec3): [Vec3, Vec3] {
  const given = xAxis ? unit3({ x: xAxis.x - n.x * dot3(xAxis, n), y: xAxis.y - n.y * dot3(xAxis, n), z: xAxis.z - n.z * dot3(xAxis, n) }) : null;
  const x0 = given ?? unit3(cross3(n, { x: 0, y: 1, z: 0 })) ?? unit3(cross3(n, { x: 0, y: 0, z: 1 }))!;
  const y0 = cross3(n, x0);
  const c = Math.cos(rollRad);
  const s = Math.sin(rollRad);
  return [
    { x: x0.x * c + y0.x * s, y: x0.y * c + y0.y * s, z: x0.z * c + y0.z * s },
    { x: y0.x * c - x0.x * s, y: y0.y * c - x0.y * s, z: y0.z * c - x0.z * s },
  ];
}

/**
 * The illuminance (lux, before any gel) an area's face gives a point with unit normal `normal` (default: facing the face's centre, as an
 * incident meter faced at the light), the face integrated over FACE_CELLS x FACE_CELLS cells. Every boxed emitter is metered this way, on
 * and off its axis: a grid cuts each part of the face by its own angle to the point, so a tight grid up close lights the point only from
 * the part of the face inside its cut-off (a disc about the foot of the point), which a whole-face formula cannot see.
 *
 * Derivation. The face (area A, on-axis luminance L0) has intensity I(theta) = L0 A p(theta), where p is the relative intensity
 * (`areaIntensityToward` / (L0 A): `softboxProfile` for a box, cos(theta) for a panel; p(0) = 1). p already holds the emitter-side cosine
 * (a Lambertian element's projected area), so a cell dA sends dI = L0 p(theta_e) dA toward the point, theta_e the angle between the face's
 * normal and the cell-to-point direction. Its illuminance there is dI cos(theta_r) / r^2, theta_r the angle at the receiver:
 *   E = sum over cells of L0 p(theta_e) cos(theta_r) dA / r^2.
 * No second emitter cosine: for a panel p = cos(theta_e) and this is the usual L cos(theta_e) cos(theta_r) dA / r^2. Cells whose light
 * arrives from behind the receiver add nothing. Never NaN; 0 for a bad pose.
 */
export function areaIlluminanceAt(e: AreaEmitter, pose: FacePose, point: Vec3, normal?: Vec3): number {
  const n = unit3(pose.direction);
  if (!n || !(e.nits > 0)) return 0;
  const toFace = unit3({ x: pose.position.x - point.x, y: pose.position.y - point.y, z: pose.position.z - point.z });
  const receiver = normal ? unit3(normal) : toFace;
  if (!receiver) return 0;
  const [ax, ay] = faceAxes(n, e.rollRad, pose.xAxis);
  const dA = (e.widthM * e.heightM) / (FACE_CELLS * FACE_CELLS);
  // The box's profile with its constants worked out once, not per cell.
  const profile = e.box ? softboxProfileFor(e.box) : null;
  let sum = 0;
  for (let i = 0; i < FACE_CELLS; i++) {
    const u = ((i + 0.5) / FACE_CELLS - 0.5) * e.widthM;
    for (let j = 0; j < FACE_CELLS; j++) {
      const v = ((j + 0.5) / FACE_CELLS - 0.5) * e.heightM;
      // From the cell to the point.
      const dx = point.x - (pose.position.x + ax.x * u + ay.x * v);
      const dy = point.y - (pose.position.y + ax.y * u + ay.y * v);
      const dz = point.z - (pose.position.z + ax.z * u + ay.z * v);
      const r2 = dx * dx + dy * dy + dz * dz;
      if (!(r2 > 1e-12)) continue;
      const r = Math.sqrt(r2);
      const cosE = (dx * n.x + dy * n.y + dz * n.z) / r;
      if (!(cosE > 0)) continue;
      const cosR = -(dx * receiver.x + dy * receiver.y + dz * receiver.z) / r;
      if (!(cosR > 0)) continue;
      const p = profile ? profile(cosE) : Math.min(1, cosE);
      sum += (p * cosR) / r2;
    }
  }
  const lux = e.nits * dA * sum;
  return Number.isFinite(lux) && lux > 0 ? lux : 0;
}
