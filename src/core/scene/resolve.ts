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

// Every override key must be a field of some node kind, so a shot can only override what a node has.
type AnyNodeKey = SceneNode extends infer N ? (N extends unknown ? keyof N : never) : never;
type OverrideKeysAreNodeKeys = keyof NodeOverride extends AnyNodeKey ? true : never;
const overrideKeysAreNodeKeys: OverrideKeysAreNodeKeys = true;
void overrideKeysAreNodeKeys;

/**
 * The base node with every defined field of `override` laid over it. Generic over the override's keys,
 * so a field added to NodeOverride later is applied without touching this. No override returns `base` itself.
 */
export function applyOverride(base: SceneNode, override: NodeOverride | undefined): SceneNode {
  if (!override) return base;
  const out: Record<string, unknown> = { ...base };
  for (const [key, value] of Object.entries(override)) if (value !== undefined) out[key] = value;
  return out as SceneNode;
}

/** The node as seen in a shot: the base node with that shot's overrides applied. Null means the base. */
export function resolveNode(doc: SceneDocument, shotId: string | null, id: string): SceneNode {
  const node = baseNode(doc, id);
  if (shotId === null) return node;
  return applyOverride(node, overrideFor(doc, shotId, id));
}

export function isOverridden(doc: SceneDocument, shotId: string | null, id: string, key: keyof NodeOverride): boolean {
  baseNode(doc, id);
  if (shotId === null) return false;
  return overrideFor(doc, shotId, id)?.[key] !== undefined;
}
