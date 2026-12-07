import type { Vec3 } from '../schema/types';
import { illuminanceAt, type BounceLight } from './bounce';
import { gelOutputFactor } from './gels';
import { softboxNits } from './photometry';

// An incident light meter for one light (docs/superpowers/specs/2026-12-07-brightness-in-stops-design.md, rules 3 and 4): the lux a light
// gives a point, the meter facing the light, and the f-stop a camera's ISO, shutter and ND need for it.

/**
 * The incident-meter constant that agrees with the renderer's exposure: a reflected meter with K = 12.5 puts 18% grey at grey, and an 18%
 * grey card in E lux has luminance 0.18 E / π, so C = 12.5 π / 0.18 (about 218; a handheld meter's usual 250 reads about ⅙ stop apart).
 */
export const METER_C = (12.5 * Math.PI) / 0.18;

/** Lux at `at` from this light alone, a meter facing it, after its gel: nothing in the way, no bounce. A sun gives its lux anywhere. Never NaN. */
export function meterLux(light: BounceLight, at: Vec3): number {
  const gel = gelOutputFactor(light.colorKelvin, light.gel);
  // A sun below the horizon lights nothing.
  if (light.lightType === 'sun') return light.intensity > 0 && light.position.y > 0 ? light.intensity * gel : 0;
  const d = { x: light.position.x - at.x, y: light.position.y - at.y, z: light.position.z - at.z };
  const len = Math.hypot(d.x, d.y, d.z);
  if (!(len > 1e-6)) return 0;
  const onAxis = light.lightType === 'softbox' ? softboxOnAxisLux(light, d, len) : null;
  if (onAxis !== null) return Number.isFinite(onAxis * gel) && onAxis > 0 ? onAxis * gel : 0;
  const lux = illuminanceAt(light, at, { x: d.x / len, y: d.y / len, z: d.z / len }).lux * gel;
  return Number.isFinite(lux) && lux > 0 ? lux : 0;
}

/**
 * A soft box's lux at a point on its axis, facing it: a Lambertian rectangle of luminance L, the sum of its four quarters from the foot of
 * the normal, each (L / 2)(x/√(1+x²) atan(y/√(1+x²)) + y/√(1+y²) atan(x/√(1+y²))) with x, y its sides over the distance. The point formula
 * over-reads a large box up close (2 x 2 m at 1 m: 4 L against 1.74 L). Null when the point is not on the axis (`d`: point to light).
 */
function softboxOnAxisLux(light: BounceLight, d: Vec3, len: number): number | null {
  const dir = light.direction;
  const dirLen = Math.hypot(dir.x, dir.y, dir.z);
  if (!(dirLen > 0)) return null;
  const along = -(d.x * dir.x + d.y * dir.y + d.z * dir.z) / dirLen;
  if (!(along > 0) || along < len * (1 - 1e-9)) return null;
  const w = Math.min(10, Math.max(0.05, light.width));
  const h = Math.min(10, Math.max(0.05, light.height));
  const x = w / 2 / along;
  const y = h / 2 / along;
  const rx = Math.sqrt(1 + x * x);
  const ry = Math.sqrt(1 + y * y);
  const quarter = (x / rx) * Math.atan(y / rx) + (y / ry) * Math.atan(x / ry);
  return 2 * softboxNits(light.intensity, w, h) * quarter;
}

/** The f-number that exposes `lux` (incident) at grey for ISO `iso`, exposure time `shutterS` (s) and `ndStops` of ND; null without light. */
export function fNumberFor(lux: number, iso: number, shutterS: number, ndStops: number): number | null {
  if (!(lux > 0) || !Number.isFinite(lux)) return null;
  const n = Math.sqrt((lux * shutterS * iso) / METER_C / 2 ** ndStops);
  return Number.isFinite(n) && n > 0 ? n : null;
}

const FULL_STOPS = ['1', '1.4', '2', '2.8', '4', '5.6', '8', '11', '16', '22', '32', '45', '64', '90', '128'];
const THIRDS = ['', '⅓', '⅔'];

/** An f-number as gaffers say it: the nearest third of a stop, named by its full stop ("f/4", "f/4 ⅓"); "under f/1", "over f/128" outside. */
export function fStopLabel(n: number): string {
  const thirds = Math.round(2 * Math.log2(n) * 3);
  if (thirds < 0) return 'under f/1';
  if (thirds > (FULL_STOPS.length - 1) * 3) return 'over f/128';
  const rem = thirds % 3;
  return `f/${FULL_STOPS[(thirds - rem) / 3]}${rem ? ` ${THIRDS[rem]}` : ''}`;
}

/** A change in stops, to the nearest third, with a true minus: "0 stops", "+1 stop", "−⅓ stop", "−2⅓ stops". */
export function stopsLabel(stops: number): string {
  const t = Math.round(stops * 3);
  if (t === 0 || !Number.isFinite(t)) return '0 stops';
  const a = Math.abs(t);
  const whole = Math.floor(a / 3);
  const text = `${whole > 0 ? whole : ''}${THIRDS[a % 3]}`;
  return `${t > 0 ? '+' : '−'}${text} ${a <= 3 ? 'stop' : 'stops'}`;
}
