import { snapScalar } from './snap';

/** Fine follows the pointer at a tenth of its normal amount. */
export const FINE_FACTOR = 0.1;
/** A turn follows the angle the pointer sweeps around the object's centre on screen, 1:1. */
export const TURN_GAIN = 1;
/** Pointer moves this close to the turn's centre on screen add nothing (the angle is meaningless there). */
export const CENTRE_DEAD_ZONE_PX = 8;

type Point = { x: number; y: number };

/** Running scale of a drag's raw change: effective = base + (raw − rawAtLastToggle) × (fine ? FINE_FACTOR : 1). Re-bases on each fine change. */
export interface DragScaler {
  apply(raw: number, fine: boolean): number;
  reset(): void;
}

export function dragScaler(): DragScaler {
  let base = 0;
  let rawAtToggle = 0;
  let fineNow: boolean | null = null;
  let lastRaw = 0;
  let lastEffective = 0;
  return {
    apply(raw, fine) {
      // Fine turned on or off: continue from where the value is, so it never jumps.
      if (fineNow !== null && fine !== fineNow) {
        base = lastEffective;
        rawAtToggle = lastRaw;
      }
      fineNow = fine;
      lastRaw = raw;
      lastEffective = base + (raw - rawAtToggle) * (fine ? FINE_FACTOR : 1);
      return lastEffective;
    },
    reset() {
      base = 0;
      rawAtToggle = 0;
      fineNow = null;
      lastRaw = 0;
      lastEffective = 0;
    },
  };
}

/** start + round(delta / step) × step (no float noise, via snapScalar), or start + delta when step is null. */
export function snapRelative(start: number, delta: number, step: number | null): number {
  const d = step === null ? delta : snapScalar(delta, step);
  const v = Math.round((start + d) * 1e6) / 1e6;
  return v === 0 ? 0 : v;
}

/** The screen angle of `p` around `c`, counter-clockwise positive (screen y runs down). */
const screenAngle = (c: Point, p: Point) => Math.atan2(c.y - p.y, p.x - c.x);

/** Signed angle (radians, counter-clockwise on screen positive, screen y down) from `from` to `to` around `centre`, in (−π, π]. */
export function sweptAngle(centre: Point, from: Point, to: Point): number {
  let a = screenAngle(centre, to) - screenAngle(centre, from);
  while (a <= -Math.PI) a += 2 * Math.PI;
  while (a > Math.PI) a -= 2 * Math.PI;
  return a;
}

/** Accumulates per-move swept angles so a full circle reads 2π (no wrap). Moves within CENTRE_DEAD_ZONE_PX of the centre add nothing. */
export interface AngleTracker {
  move(p: Point): number;
}

export function angleTracker(centre: Point, start: Point): AngleTracker {
  const outside = (p: Point) => Math.hypot(p.x - centre.x, p.y - centre.y) >= CENTRE_DEAD_ZONE_PX;
  // The last point outside the dead zone (null: none yet); the next move's angle is counted from it.
  let last: Point | null = outside(start) ? start : null;
  let total = 0;
  return {
    move(p) {
      if (!outside(p)) return total;
      if (last !== null) total += sweptAngle(centre, last, p);
      last = p;
      return total;
    },
  };
}

export type DragChange = { kind: 'move'; delta: { x: number; y: number; z: number } } | { kind: 'turn'; radians: number };

const MINUS = '−';

/** A signed number as shown: "+" or U+2212, never minus zero (the sign follows the rounded text). */
function signed(value: number, text: (abs: number) => string): string {
  const t = text(Math.abs(value));
  const zero = Number.parseFloat(t) === 0;
  return `${value < 0 && !zero ? MINUS : '+'}${t}`;
}

/** A distance in metres: below 10 cm one decimal of cm (none when it is .0: "4 cm"), up to 1 m whole cm, from 1 m metres with 2 decimals. */
function distance(abs: number): string {
  const cm1 = Math.round(abs * 1000) / 10;
  if (cm1 < 10) return `${Number.isInteger(cm1) ? cm1 : cm1.toFixed(1)} cm`;
  const cm = Math.round(abs * 100);
  if (cm < 100) return `${cm} cm`;
  return `${(Math.round(abs * 100) / 100).toFixed(2)} m`;
}

const isZero = (metres: number) => Number.parseFloat(distance(Math.abs(metres))) === 0;

/**
 * The readout shown during a drag: the change from its start ("+12 cm along X", "X +12 cm · Z −4 cm", "+3.5°"), then " · Fine" and " · Snap"
 * when on. Contract (ruling R8): callers pass the change the object or target actually got, after every clamp (the scene's bounds, a
 * height's floor and ceiling), never the one the pointer asked for.
 */
export function formatDragReadout(change: DragChange, fine: boolean, snap: boolean): string {
  let text: string;
  if (change.kind === 'turn') {
    text = signed((change.radians * 180) / Math.PI, (abs) => `${abs.toFixed(1)}°`);
  } else {
    const axes = (['x', 'y', 'z'] as const).filter((k) => !isZero(change.delta[k]));
    if (axes.length === 0) text = signed(0, distance);
    else if (axes.length === 1) text = `${signed(change.delta[axes[0]!], distance)} along ${axes[0]!.toUpperCase()}`;
    else text = axes.map((k) => `${k.toUpperCase()} ${signed(change.delta[k], distance)}`).join(' · ');
  }
  if (fine) text += ' · Fine';
  if (snap) text += ' · Snap';
  return text;
}
