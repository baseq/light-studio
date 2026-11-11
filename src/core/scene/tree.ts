import type { SceneDocument } from '../schema/types';

/** Ids of the nodes whose parent is `parentId` (null for roots), in nodeOrder order. */
export function childrenOf(doc: SceneDocument, parentId: string | null): string[] {
  return doc.nodeOrder.filter((nid) => Object.hasOwn(doc.nodes, nid) && doc.nodes[nid]?.parentId === parentId);
}

/** All nodes below `id` (breadth first), excluding `id` itself. */
export function descendantsOf(doc: SceneDocument, id: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>([id]);
  const queue = [id];
  for (let cur = queue.shift(); cur !== undefined; cur = queue.shift()) {
    for (const child of childrenOf(doc, cur)) {
      if (seen.has(child)) continue;
      seen.add(child);
      out.push(child);
      queue.push(child);
    }
  }
  return out;
}

/** True when `ancestorId` is a strict ancestor of `id`. */
export function isAncestor(doc: SceneDocument, ancestorId: string, id: string): boolean {
  const seen = new Set<string>();
  let cur: string | null = Object.hasOwn(doc.nodes, id) ? (doc.nodes[id]?.parentId ?? null) : null;
  while (cur !== null && !seen.has(cur)) {
    if (cur === ancestorId) return true;
    seen.add(cur);
    cur = Object.hasOwn(doc.nodes, cur) ? (doc.nodes[cur]?.parentId ?? null) : null;
  }
  return false;
}
