import type { LightNode } from '../schema/types';
import { MODIFIER_LAMPS } from '../schema/types';
import { softboxFace, softboxOnAxisNits, softboxProfile, type Softbox } from './modifiers/softbox';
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
