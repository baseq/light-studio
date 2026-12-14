import type { SceneDocument, Transform, Vec3 } from '../schema/types';
import { rotateVector } from './aim';
import { resolveNode } from './resolve';

// Where things are in the world. A node's transform, its target and its position are in its parent's space (the world for a node at the
// top level); a parent's transform takes a point of its own space to its parent's: scaled, then turned, then moved. These compose a chain
// of parents point by point (exactly, whatever the parents' scales and turns), as seen in a shot (`shotId`; null: the base nodes).

const conjugate = (q: Transform['rotation']) => ({ x: -q.x, y: -q.y, z: -q.z, w: q.w });

/** The transforms of `parentId` and its parents, nearest first (each as seen in the shot); none for null. Stops at a missing node or a cycle. */
function chainOf(doc: SceneDocument, shotId: string | null, parentId: string | null): Transform[] {
  const out: Transform[] = [];
  const seen = new Set<string>();
  for (let id = parentId; id !== null && Object.hasOwn(doc.nodes, id) && !seen.has(id); ) {
    seen.add(id);
    const n = resolveNode(doc, shotId, id);
    if (n.kind === 'wall') break; // never a parent (see parse.ts)
    out.push(n.transform);
    id = n.parentId;
  }
  return out;
}

/** A point of `parentId`'s space (the world for null) in the world. */
export function parentToWorld(doc: SceneDocument, shotId: string | null, parentId: string | null, p: Vec3): Vec3 {
  let v = { x: p.x, y: p.y, z: p.z };
  for (const t of chainOf(doc, shotId, parentId)) {
    const r = rotateVector(t.rotation, { x: v.x * t.scale.x, y: v.y * t.scale.y, z: v.z * t.scale.z });
    v = { x: r.x + t.position.x, y: r.y + t.position.y, z: r.z + t.position.z };
  }
  return v;
}

/** A direction of `parentId`'s space (the world for null) in the world: scaled and turned by each parent, not moved (not normalised). */
export function parentVectorToWorld(doc: SceneDocument, shotId: string | null, parentId: string | null, v: Vec3): Vec3 {
  let out = { x: v.x, y: v.y, z: v.z };
  for (const t of chainOf(doc, shotId, parentId)) out = rotateVector(t.rotation, { x: out.x * t.scale.x, y: out.y * t.scale.y, z: out.z * t.scale.z });
  return out;
}

/** A world point in `parentId`'s space (the world for null): the inverse of `parentToWorld`. */
export function worldToParent(doc: SceneDocument, shotId: string | null, parentId: string | null, p: Vec3): Vec3 {
  let v = { x: p.x, y: p.y, z: p.z };
  for (const t of chainOf(doc, shotId, parentId).reverse()) {
    const r = rotateVector(conjugate(t.rotation), { x: v.x - t.position.x, y: v.y - t.position.y, z: v.z - t.position.z });
    v = { x: r.x / t.scale.x, y: r.y / t.scale.y, z: r.z / t.scale.z };
  }
  return v;
}
