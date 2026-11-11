import type { NodeOverride, SceneDocument, SceneNode } from '../schema/types';

function baseNode(doc: SceneDocument, id: string): SceneNode {
  const node = Object.hasOwn(doc.nodes, id) ? doc.nodes[id] : undefined;
  if (!node) throw new Error(`Unknown node: ${id}`);
  return node;
}

function overrideFor(doc: SceneDocument, shotId: string, id: string): NodeOverride | undefined {
  const shot = Object.hasOwn(doc.shots, shotId) ? doc.shots[shotId] : undefined;
  if (!shot) throw new Error(`Unknown shot: ${shotId}`);
  return Object.hasOwn(shot.overrides, id) ? shot.overrides[id] : undefined;
}

/** The node as seen in a shot: the base node with that shot's overrides applied. Null means the base. */
export function resolveNode(doc: SceneDocument, shotId: string | null, id: string): SceneNode {
  const node = baseNode(doc, id);
  if (shotId === null) return node;
  const o = overrideFor(doc, shotId, id);
  if (!o) return node;
  return {
    ...node,
    ...(o.transform !== undefined && { transform: o.transform }),
    ...(o.visible !== undefined && { visible: o.visible }),
  };
}

export function isOverridden(doc: SceneDocument, shotId: string | null, id: string, key: keyof NodeOverride): boolean {
  baseNode(doc, id);
  if (shotId === null) return false;
  return overrideFor(doc, shotId, id)?.[key] !== undefined;
}
