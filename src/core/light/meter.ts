import type { Vec3 } from '../schema/types';
import { illuminanceAt, type BounceLight } from './bounce';
import { gelOutputFactor } from './gels';
import { areaIlluminanceAt, areaLuxOnAxis, emitterOf } from './emitter';

// An incident light meter for one light (docs/superpowers/specs/2026-12-07-brightness-in-stops-design.md, rules 3 and 4): the lux a light
// gives a point, the meter facing the light, and the f-stop a camera's ISO, shutter and ND need for it.

/**
 * The incident-meter constant that agrees with the renderer's exposure: a reflected meter with K = 12.5 puts 18% grey at grey, and an 18%
 * grey card in E lux has luminance 0.18 E / π, so C = 12.5 π / 0.18 (about 218; a handheld meter's usual 250 reads about ⅙ stop apart).
 */
export const METER_C = (12.5 * Math.PI) / 0.18;

/**
 * Lux at `at` from this light alone, a meter facing it, after its gel: nothing in the way, no bounce. A sun gives its lux anywhere. A soft
 * box's face, anywhere, is integrated over its cells, each through the box's profile (`areaIlluminanceAt`: a grid cuts each part of the
 * face by its own angle to the meter). A panel on its axis reads as a lit rectangle (`areaLuxOnAxis`); anywhere else, and any other light,
 * as its intensity toward the point over the distance squared. Never NaN.
 */
export function meterLux(light: BounceLight, at: Vec3): number {
  const gel = gelOutputFactor(light.colorKelvin, light.gel);
  const e = emitterOf(light);
  // A sun below the horizon lights nothing.
  if (e.kind === 'sun') return e.lux > 0 && light.position.y > 0 ? e.lux * gel : 0;
  const d = { x: light.position.x - at.x, y: light.position.y - at.y, z: light.position.z - at.z };
  const len = Math.hypot(d.x, d.y, d.z);
  if (!(len > 1e-6)) return 0;
  // A soft box's face, on its axis and off it: integrated over its cells, each through the box's profile (a grid cuts each part of the
  // face by its own angle to the meter).
  if (e.kind === 'area' && e.box) {
    const lux = areaIlluminanceAt(e, { position: light.position, direction: light.direction, xAxis: light.xAxis }, at) * gel;
    return Number.isFinite(lux) && lux > 0 ? lux : 0;
  }
  const along = e.kind === 'area' ? onAxisDistance(light.direction, d, len) : null;
  const lux = (e.kind === 'area' && along !== null ? areaLuxOnAxis(e, along) : illuminanceAt(light, at, { x: d.x / len, y: d.y / len, z: d.z / len }).lux) * gel;
  return Number.isFinite(lux) && lux > 0 ? lux : 0;
}

/** The distance along the light's axis to a point on it, in front (`d`: point to light, `len` its length); null off the axis or behind. */
function onAxisDistance(dir: Vec3, d: Vec3, len: number): number | null {
  const dirLen = Math.hypot(dir.x, dir.y, dir.z);
  if (!(dirLen > 0)) return null;
  const along = -(d.x * dir.x + d.y * dir.y + d.z * dir.z) / dirLen;
  if (!(along > 0) || along < len * (1 - 1e-9)) return null;
  return along;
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
