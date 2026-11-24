import type { SceneDocument } from '../schema/types';

/**
 * The environment keys only the editor view uses: the viewer's exposure (`exposureEv`). There is no viewer Auto setting to add: the viewer's
 * Auto is a one-shot button that writes `exposureEv`. Every other key (the sky source, its illuminance and rotation, whether it is the
 * background, and any key added later) changes what the camera sees.
 */
export const VIEWER_ONLY_ENVIRONMENT_KEYS = ['exposureEv'] as const;

/** Deep equality of plain JSON values (what a document holds): numbers, strings, booleans, null, arrays and plain objects. */
export function samePlain(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null || Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  return ka.length === kb.length && ka.every((k) => Object.hasOwn(b, k) && samePlain((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

/**
 * True when `next` differs from `prev` only in viewer-only environment keys (see VIEWER_ONLY_ENVIRONMENT_KEYS), at least one of which
 * changed: what only the editor view shows. Every other top-level part must be the same object (edits share what they do not change); the
 * environment, which an edit copies whole, is compared key by key by value, so a key this code does not know counts as a change the camera
 * sees.
 */
export function onlyViewerExposureChanged(prev: SceneDocument, next: SceneDocument): boolean {
  if (prev === next) return false;
  const prevKeys = Object.keys(prev);
  const nextKeys = Object.keys(next) as (keyof SceneDocument)[];
  if (prevKeys.length !== nextKeys.length) return false;
  for (const key of nextKeys) if (key !== 'environment' && (!Object.hasOwn(prev, key) || next[key] !== prev[key])) return false;
  const a = prev.environment as Record<string, unknown>;
  const b = next.environment as Record<string, unknown>;
  const viewerOnly = (k: string) => (VIEWER_ONLY_ENVIRONMENT_KEYS as readonly string[]).includes(k);
  const others = (o: Record<string, unknown>) => Object.keys(o).filter((k) => !viewerOnly(k));
  const ka = others(a);
  const kb = others(b);
  if (ka.length !== kb.length || !ka.every((k) => Object.hasOwn(b, k) && samePlain(a[k], b[k]))) return false;
  return VIEWER_ONLY_ENVIRONMENT_KEYS.some((k) => a[k] !== b[k]);
}
