import type { EnvironmentSource, SceneDocument } from '../schema/types';

const sameSource = (a: EnvironmentSource, b: EnvironmentSource): boolean =>
  a === b || (a.kind === b.kind && (a.kind === 'none' || (a.kind === 'builtin' ? a.name === (b as typeof a).name : a.assetId === (b as typeof a).assetId)));

/**
 * True when `next` differs from `prev` only in the viewer's exposure (`environment.exposureEv`): what only the editor view shows. Every other
 * top-level part must be the same object (edits share what they do not change); the environment, which an edit copies whole, is compared field
 * by field.
 */
export function onlyViewerExposureChanged(prev: SceneDocument, next: SceneDocument): boolean {
  if (prev === next) return false;
  for (const key of Object.keys(next) as (keyof SceneDocument)[]) if (key !== 'environment' && next[key] !== prev[key]) return false;
  if (Object.keys(prev).length !== Object.keys(next).length) return false;
  const a = prev.environment;
  const b = next.environment;
  return (
    a.exposureEv !== b.exposureEv &&
    a.illuminanceLux === b.illuminanceLux &&
    a.rotationDeg === b.rotationDeg &&
    a.showBackground === b.showBackground &&
    sameSource(a.source, b.source)
  );
}
