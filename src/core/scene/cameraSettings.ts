import type { SceneDocument } from '../schema/types';
import { samePlain } from './viewerExposure';

/**
 * A camera's settings that change only how its image is exposed or overlaid, not what its scene render holds: ISO, shutter angle, frame
 * rate and ND (the exposure, applied by the camera view's display pass), and the frame guide (a DOM overlay). The aperture is not here: it
 * changes depth of field.
 */
export const CAMERA_EXPOSURE_KEYS = ['iso', 'shutterAngle', 'frameRate', 'ndStops', 'frameGuide'] as const;

/** A camera's lens and sensor settings: they change the camera view's framing or blur, but nothing any shadow map holds. */
export const CAMERA_OPTICS_KEYS = ['focalLength', 'fNumber', 'focusDistance', 'sensorWidth', 'sensorHeight', 'sensorPreset'] as const;

const EXPOSURE = new Set<string>(CAMERA_EXPOSURE_KEYS);
const SETTINGS = new Set<string>([...CAMERA_EXPOSURE_KEYS, ...CAMERA_OPTICS_KEYS]);

type Plain = Record<string, unknown>;

const own = (o: Plain, k: string): unknown => (Object.hasOwn(o, k) ? o[k] : undefined);

/**
 * Compares two plain records key by key, by value (a key added or removed counts as differing): 'other' when a key outside `allowed`
 * differs, else 'allowed' when an allowed key does, else 'none'.
 */
function compareRecords(a: Plain, b: Plain, allowed: Set<string>): 'none' | 'allowed' | 'other' {
  let result: 'none' | 'allowed' = 'none';
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const k of keys) {
    if (Object.hasOwn(a, k) === Object.hasOwn(b, k) && samePlain(own(a, k), own(b, k))) continue;
    if (!allowed.has(k)) return 'other';
    result = 'allowed';
  }
  return result;
}

/**
 * True when `next` differs from `prev` only in the `allowed` keys of camera nodes (on the node itself or in a shot's override of a camera
 * node), at least one of which changed. Compared generically: every other top-level part must be the same object (edits share what they
 * do not change; a top-level key added or removed counts as a change), every node and shot is compared key by key by value, and a key this
 * code does not know counts as a change. Pure.
 */
function onlyCameraKeysChanged(prev: SceneDocument, next: SceneDocument, allowed: Set<string>): boolean {
  if (prev === next) return false;
  const p = prev as unknown as Plain;
  const n = next as unknown as Plain;
  const topKeys = new Set([...Object.keys(p), ...Object.keys(n)]);
  for (const k of topKeys) {
    if (k === 'nodes' || k === 'shots') continue;
    if (!Object.hasOwn(p, k) || !Object.hasOwn(n, k) || p[k] !== n[k]) return false;
  }
  let changed = false;
  // Nodes: the same ids; a changed node must be a camera (in both) whose differences are all allowed keys.
  const pn = prev.nodes as Record<string, Plain>;
  const nn = next.nodes as Record<string, Plain>;
  if (pn !== nn) {
    const ids = new Set([...Object.keys(pn), ...Object.keys(nn)]);
    for (const id of ids) {
      const a = Object.hasOwn(pn, id) ? pn[id] : undefined;
      const b = Object.hasOwn(nn, id) ? nn[id] : undefined;
      if (a === b) continue;
      if (!a || !b || a.kind !== 'camera' || b.kind !== 'camera') return false;
      const c = compareRecords(a, b, allowed);
      if (c === 'other') return false;
      if (c === 'allowed') changed = true;
    }
  }
  // Shots: the same ids and everything but the overrides the same; an override that changed must be of a camera node, by allowed keys.
  const ps = prev.shots as Record<string, Plain>;
  const ns = next.shots as Record<string, Plain>;
  if (ps !== ns) {
    const ids = new Set([...Object.keys(ps), ...Object.keys(ns)]);
    for (const id of ids) {
      const a = Object.hasOwn(ps, id) ? ps[id] : undefined;
      const b = Object.hasOwn(ns, id) ? ns[id] : undefined;
      if (a === b) continue;
      if (!a || !b) return false;
      if (compareRecords(a, b, new Set(['overrides'])) === 'other') return false;
      const ao = (own(a, 'overrides') ?? {}) as Record<string, Plain>;
      const bo = (own(b, 'overrides') ?? {}) as Record<string, Plain>;
      const nodeIds = new Set([...Object.keys(ao), ...Object.keys(bo)]);
      for (const nodeId of nodeIds) {
        const x = (own(ao, nodeId) ?? {}) as Plain;
        const y = (own(bo, nodeId) ?? {}) as Plain;
        if (x === y) continue;
        const c = compareRecords(x, y, allowed);
        if (c === 'none') continue;
        if (c === 'other' || own(nn, nodeId) === undefined || (own(nn, nodeId) as Plain).kind !== 'camera') return false;
        changed = true;
      }
    }
  }
  return changed;
}

/**
 * Only cameras' exposure keys (CAMERA_EXPOSURE_KEYS) changed: the camera view's scene render and depth of field still hold; its kept image
 * can be presented again through the display pass with the new exposure.
 */
export function onlyCameraExposureChanged(prev: SceneDocument, next: SceneDocument): boolean {
  return onlyCameraKeysChanged(prev, next, EXPOSURE);
}

/**
 * Only cameras' optics or exposure keys (CAMERA_OPTICS_KEYS, CAMERA_EXPOSURE_KEYS) changed: no shadow map changes (cameras cast none, their
 * helpers are editor-only), though optics change the camera view's framing or blur and so its render.
 */
export function onlyCameraSettingsChanged(prev: SceneDocument, next: SceneDocument): boolean {
  return onlyCameraKeysChanged(prev, next, SETTINGS);
}
