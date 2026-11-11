import type { NodeOverride, SceneDocument, SceneNode, Shot, Transform } from '../schema/types';
import { MIN_SCALE } from '../math/snap';
import { descendantsOf, isAncestor } from './tree';

// Every function mutates `doc` in place (intended for Immer drafts) and validates its
// arguments before the first write, so a thrown Error leaves the document untouched.

const COLOR = /^#[0-9a-fA-F]{6}$/;

function requireNode(doc: SceneDocument, id: string): SceneNode {
  const node = Object.hasOwn(doc.nodes, id) ? doc.nodes[id] : undefined;
  if (!node) throw new Error(`Unknown node: ${id}`);
  return node;
}

function requireShot(doc: SceneDocument, shotId: string): Shot {
  const shot = Object.hasOwn(doc.shots, shotId) ? doc.shots[shotId] : undefined;
  if (!shot) throw new Error(`Unknown shot: ${shotId}`);
  return shot;
}

/** An id usable as a new record key: non-empty, not `__proto__`, not already present. */
function requireFreeKey(record: object, id: string, what: string): void {
  if (id.length === 0 || id === '__proto__') throw new Error(`Invalid ${what} id: ${id}`);
  if (Object.hasOwn(record, id)) throw new Error(`Duplicate ${what} id: ${id}`);
}

/** A NaN would serialise as null and make the scene unopenable, so refuse it before anything is written. */
function requireTransform(t: Transform): void {
  const parts = { position: t.position, rotation: t.rotation, scale: t.scale };
  for (const [part, v] of Object.entries(parts)) {
    for (const [axis, n] of Object.entries(v)) {
      if (!Number.isFinite(n)) throw new Error(`Invalid ${part}.${axis}: ${n}`);
    }
  }
  for (const [axis, n] of Object.entries(t.scale)) {
    if (n < MIN_SCALE) throw new Error(`Scale ${axis} must be at least ${MIN_SCALE}: ${n}`);
  }
}

function requireName(name: string): void {
  if (name.trim().length === 0) throw new Error('Name must not be blank');
}

// Plain copies. structuredClone throws on Immer draft proxies, so copy by hand.
function copyTransform(t: Transform): Transform {
  return { position: { ...t.position }, rotation: { ...t.rotation }, scale: { ...t.scale } };
}

/** A deep copy of JSON-like data (plain objects, arrays, primitives). Reads through Immer drafts safely. */
function copyPlain<T>(value: T): T {
  if (Array.isArray(value)) return value.map(copyPlain) as T;
  if (typeof value === 'object' && value !== null) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) if (v !== undefined) out[k] = copyPlain(v);
    return out as T;
  }
  return value;
}

/** Generic over the override's keys, so a field added to NodeOverride later is copied too. */
function copyOverride(o: NodeOverride): NodeOverride {
  return copyPlain(o);
}

function copyOverrides(overrides: Shot['overrides']): Shot['overrides'] {
  const out: Shot['overrides'] = {};
  for (const [key, o] of Object.entries(overrides)) out[key] = copyOverride(o);
  return out;
}

function copyNode(node: SceneNode): SceneNode {
  return { ...node, transform: copyTransform(node.transform) };
}

export function addNode(doc: SceneDocument, node: SceneNode): void {
  requireFreeKey(doc.nodes, node.id, 'node');
  requireName(node.name);
  if (node.parentId !== null) requireNode(doc, node.parentId);
  doc.nodes[node.id] = copyNode(node);
  doc.nodeOrder.push(node.id);
}

export function removeNode(doc: SceneDocument, id: string): void {
  requireNode(doc, id);
  const removed = new Set([id, ...descendantsOf(doc, id)]);
  for (const rid of removed) delete doc.nodes[rid];
  doc.nodeOrder = doc.nodeOrder.filter((nid) => !removed.has(nid));
  for (const shot of Object.values(doc.shots)) {
    for (const rid of removed) delete shot.overrides[rid];
    if (shot.cameraId !== null && removed.has(shot.cameraId)) shot.cameraId = null;
  }
}

export function setTransform(doc: SceneDocument, shotId: string | null, id: string, t: Transform): void {
  const node = requireNode(doc, id);
  requireTransform(t);
  if (shotId === null) {
    node.transform = copyTransform(t);
    return;
  }
  const shot = requireShot(doc, shotId);
  shot.overrides[id] = { ...(Object.hasOwn(shot.overrides, id) ? shot.overrides[id] : undefined), transform: copyTransform(t) };
}

export function setVisible(doc: SceneDocument, shotId: string | null, id: string, visible: boolean): void {
  const node = requireNode(doc, id);
  if (shotId === null) {
    node.visible = visible;
    return;
  }
  const shot = requireShot(doc, shotId);
  shot.overrides[id] = { ...(Object.hasOwn(shot.overrides, id) ? shot.overrides[id] : undefined), visible };
}

export function setNodeProps(doc: SceneDocument, id: string, patch: { name?: string; color?: string }): void {
  const node = requireNode(doc, id);
  if (patch.name !== undefined) requireName(patch.name);
  if (patch.color !== undefined && !COLOR.test(patch.color)) throw new Error(`Invalid colour: ${patch.color}`);
  if (patch.name !== undefined) node.name = patch.name;
  if (patch.color !== undefined) node.color = patch.color;
}

export function setTitle(doc: SceneDocument, title: string): void {
  requireName(title);
  doc.metadata.title = title;
}

/** Stores `local` as the base transform. Keeping the world position is the caller's job. */
export function reparent(doc: SceneDocument, id: string, parentId: string | null, local: Transform): void {
  const node = requireNode(doc, id);
  requireTransform(local);
  if (parentId !== null) {
    requireNode(doc, parentId);
    if (parentId === id || isAncestor(doc, id, parentId)) throw new Error('Cannot parent a node under itself or its descendant');
  }
  node.parentId = parentId;
  node.transform = copyTransform(local);
}

export function duplicateNode(doc: SceneDocument, id: string, makeId: () => string): string {
  const root = requireNode(doc, id);
  const sourceIds = [id, ...descendantsOf(doc, id)];
  const idMap = new Map<string, string>();
  for (const sid of sourceIds) {
    const nid = makeId();
    requireFreeKey(doc.nodes, nid, 'node');
    if ([...idMap.values()].includes(nid)) throw new Error(`Duplicate node id: ${nid}`);
    idMap.set(sid, nid);
  }
  const copies = sourceIds.map((sid): SceneNode => {
    const copy = copyNode(requireNode(doc, sid));
    copy.id = idMap.get(sid) as string;
    if (sid === id) {
      copy.name = `${root.name} copy`;
      copy.transform.position.x += 0.5;
    } else {
      copy.parentId = idMap.get(copy.parentId as string) as string;
    }
    return copy;
  });
  for (const copy of copies) {
    doc.nodes[copy.id] = copy;
    doc.nodeOrder.push(copy.id);
  }
  return idMap.get(id) as string;
}

/** Promotes the shot's override of `key` to the base node and clears that key from every shot. No-op if the shot does not override it. */
export function applyToAllShots(doc: SceneDocument, shotId: string, id: string, key: keyof NodeOverride): void {
  const node = requireNode(doc, id);
  const shot = requireShot(doc, shotId);
  const o = Object.hasOwn(shot.overrides, id) ? shot.overrides[id] : undefined;
  if (!o || o[key] === undefined) return;
  // Every override key is a node field (checked in resolve.ts), so the value goes to the same key on the node.
  (node as Record<string, unknown>)[key] = copyPlain(o[key]);
  for (const s of Object.values(doc.shots)) {
    if (!Object.hasOwn(s.overrides, id)) continue;
    const entry = s.overrides[id];
    if (!entry) continue;
    delete entry[key];
    if (Object.keys(entry).length === 0) delete s.overrides[id];
  }
}

export function addShot(doc: SceneDocument, shot: Shot, copyOverridesFrom: string | null): void {
  requireFreeKey(doc.shots, shot.id, 'shot');
  if (shot.cameraId !== null) requireNode(doc, shot.cameraId);
  const source = copyOverridesFrom === null ? null : requireShot(doc, copyOverridesFrom);
  for (const nodeId of Object.keys(shot.overrides)) requireNode(doc, nodeId);
  const added: Shot = { ...shot, overrides: copyOverrides(source ? source.overrides : shot.overrides) };
  doc.shots[added.id] = added;
  doc.shotOrder.push(added.id);
}

export function removeShot(doc: SceneDocument, shotId: string): void {
  requireShot(doc, shotId);
  delete doc.shots[shotId];
  doc.shotOrder = doc.shotOrder.filter((sid) => sid !== shotId);
}
