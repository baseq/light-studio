import type { z } from 'zod';
import { AssetEntrySchema, BoundsSchema, EnvironmentSchema, MODIFIER_LAMPS, NODE_FIELD_SCHEMAS, OVERRIDABLE_KEYS } from '../schema/types';
import type { AssetEntry, Bounds, Environment, LightType, NodeOverride, SceneDocument, SceneNode, Shot, Transform, Vec3, WallNode } from '../schema/types';
import { MIN_SCALE } from '../math/snap';
import { SENSOR_PRESETS } from '../optics/sensors';
import { aimRotation, sameRotation, yawOfRotation } from './aim';
import { BOUNDS_DIMENSIONS, clampFloorToBounds, clampLocalToBounds, clampWallMove, minBoundsFor } from './bounds';
import { parentToWorld } from './world';
import { resolveNode } from './resolve';
import { descendantsOf, isAncestor } from './tree';
import { panelMetres } from './modifiers';
import { JOIN_EPSILON_M, moveWall, wallLength, wallTransform } from './walls';

// Every function mutates `doc` in place (intended for Immer drafts) and validates its
// arguments before the first write, so a thrown Error leaves the document untouched.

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
/** Whether two plain values (numbers, strings, arrays, objects of them) hold the same data, whatever the key order. */
function samePlain(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a).filter((k) => (a as Record<string, unknown>)[k] !== undefined);
  const kb = Object.keys(b).filter((k) => (b as Record<string, unknown>)[k] !== undefined);
  return ka.length === kb.length && ka.every((k) => Object.hasOwn(b, k) && samePlain((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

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
  // A wall's ends are objects: the copy gets its own (it has no transform).
  if (node.kind === 'wall') return { ...node, start: { ...node.start }, end: { ...node.end } };
  const copy = { ...node, transform: copyTransform(node.transform) };
  // A light's gel and a light's, camera's or board's target are objects too: the copy gets its own.
  if (copy.kind === 'light') copy.gel = copyPlain(copy.gel);
  if (hasTarget(copy)) copy.target = copyPlain(copy.target);
  return copy;
}

/** The kinds of node that have a target: lights, cameras and (M3 Task 5c) bounce boards and diffusion frames, turned to face something. */
export type TargetedNode = Extract<SceneNode, { target: unknown }>;

export function hasTarget(node: SceneNode): node is TargetedNode {
  return node.kind === 'light' || node.kind === 'camera' || node.kind === 'board' || node.kind === 'frame';
}

/** Whether a node can be aimed at a target: a light (not a sun or moon, which keep their sky placement), a camera, a board or a frame. */
export function isAimable(node: SceneNode): boolean {
  return (node.kind === 'light' && node.lightType !== 'sun') || node.kind === 'camera' || node.kind === 'board' || node.kind === 'frame';
}

/** A sun or moon stands far off in the sky: the scene's bounds do not hold it. */
function inSky(node: SceneNode): boolean {
  return node.kind === 'light' && node.lightType === 'sun';
}

/** A node's target as seen (in a shot, with its overrides), or null when it is free or cannot be aimed. */
function targetOf(node: SceneNode): Vec3 | null {
  return isAimable(node) && hasTarget(node) ? node.target : null;
}

/**
 * How a placement is held inside the bounds. `onFloor`: a floor placement (To floor, a model import), whose height is where the object's
 * geometry rests on the floor: the origin may then be below y = 0, so the height is not held (x and z are).
 */
export type PlaceOptions = { onFloor?: boolean };

/** Adds a node, placed inside the bounds (see `PlaceOptions`; a wall's ends on the floor and its height up to the bounds' height). */
export function addNode(doc: SceneDocument, node: SceneNode, { onFloor = false }: PlaceOptions = {}): void {
  requireFreeKey(doc.nodes, node.id, 'node');
  requireName(node.name);
  if (node.parentId !== null && requireNode(doc, node.parentId).kind === 'wall') throw new Error('A wall cannot be a parent');
  if (node.kind === 'wall') requireWallShape(node);
  if (node.kind === 'model') {
    const asset = Object.hasOwn(doc.assets, node.assetId) ? doc.assets[node.assetId] : undefined;
    if (!asset || asset.kind !== 'model') throw new Error(`Not a known model asset: ${node.assetId}`);
  }
  const added = copyNode(node);
  // Placed inside the bounds (a wall drawn past the edge ends at it); a sun or moon stands in the sky.
  if (added.kind === 'wall') {
    added.start = clampFloorToBounds(added.start, doc.bounds);
    added.end = clampFloorToBounds(added.end, doc.bounds);
    added.height = Math.min(added.height, doc.bounds.height);
    requireWallShape(added);
  } else if (!inSky(added)) {
    added.transform.position = clampLocalToBounds(doc, null, added.parentId, added.transform.position, { holdY: !onFloor });
  }
  liftPanel(doc, added);
  doc.nodes[node.id] = added;
  doc.nodeOrder.push(node.id);
}

/**
 * A board or frame at the top level (M3 Task 5c, review M1) never reaches through the floor: its centre is at least half its side up (as it
 * stands upright), and no higher than the top of the bounds. A panel already higher is left where it is.
 */
function liftPanel(doc: SceneDocument, node: SceneNode): void {
  if ((node.kind !== 'board' && node.kind !== 'frame') || node.parentId !== null) return;
  const p = node.transform.position;
  const y = Math.min(doc.bounds.height, Math.max(p.y, panelMetres(node.size) / 2));
  if (y !== p.y) node.transform.position = { ...p, y };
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
  if (doc.activeCameraId !== null && removed.has(doc.activeCameraId)) {
    doc.activeCameraId = doc.nodeOrder.find((nid) => Object.hasOwn(doc.nodes, nid) && doc.nodes[nid]?.kind === 'camera') ?? null;
  }
}

/** Makes a camera node the one the camera view looks through, or none. */
export function setActiveCamera(doc: SceneDocument, id: string | null): void {
  if (id !== null && requireNode(doc, id).kind !== 'camera') throw new Error(`Not a camera: ${id}`);
  doc.activeCameraId = id;
}

/**
 * A camera's sensor size follows its preset: choosing a preset sets the width and height, and editing either switches the preset to
 * custom. Returns the patch with that applied; a preset chosen together with a size that is not the preset's is refused.
 */
function withSensorRule(node: SceneNode, clean: Record<string, unknown>): Record<string, unknown> {
  if (node.kind !== 'camera') return clean;
  const preset = clean.sensorPreset;
  const sized = 'sensorWidth' in clean || 'sensorHeight' in clean;
  if (preset === undefined) return sized ? { ...clean, sensorPreset: 'custom' } : clean;
  if (preset === 'custom') return clean;
  const size = SENSOR_PRESETS[preset as keyof typeof SENSOR_PRESETS];
  if ((clean.sensorWidth ?? size.width) !== size.width || (clean.sensorHeight ?? size.height) !== size.height) {
    throw new Error(`The ${String(preset)} preset is ${size.width} x ${size.height} mm`);
  }
  return { ...clean, sensorWidth: size.width, sensorHeight: size.height };
}

const IDENTITY_KEYS = ['id', 'kind', 'parentId'];

/** A wall must have a length (its ends at least `JOIN_EPSILON_M` apart): see walls.ts. */
function requireWallShape(w: Pick<WallNode, 'start' | 'end'>): void {
  if (!(wallLength(w) >= JOIN_EPSILON_M)) throw new Error('A wall must have a length');
}
const isOverridable = (key: string): boolean => (OVERRIDABLE_KEYS as readonly string[]).includes(key);

/** Deletes `key` from every shot's override of node `id`, and an override left empty. */
function dropOverrideKey(doc: SceneDocument, id: string, key: keyof NodeOverride): void {
  for (const shot of Object.values(doc.shots)) {
    const o = Object.hasOwn(shot.overrides, id) ? shot.overrides[id] : undefined;
    if (!o || !Object.hasOwn(o, key)) continue;
    delete o[key];
    if (Object.keys(o).length === 0) delete shot.overrides[id];
  }
}

/**
 * Sets fields of a node. Overridable keys go to the shot's override when `shotId` is not null, every
 * other key to the base node. Every key and value is checked before anything is written. A wall is the same in every shot: all of its
 * fields go to the base node, and its ends must stay apart.
 *
 * A light's modifier (light modifiers design, "Data model"): only a lamp in `MODIFIER_LAMPS` holds one, so a modifier given to any other
 * light, in the base or a shot, is refused (as a reload would refuse it). A light turned into a type that holds none loses its modifier,
 * in the base and in every shot, in the same step. Taking the base node's modifier away takes away every shot's override of it too (a
 * shot cannot keep a box the lamp no longer has fitted); in a shot, taking it away is that shot's override (null).
 */
export function updateNode(doc: SceneDocument, shotId: string | null, id: string, patch: Record<string, unknown>): void {
  const node = requireNode(doc, id);
  const fields: Record<string, z.ZodType> = NODE_FIELD_SCHEMAS[node.kind];
  const entries = Object.entries(patch);
  const clean: Record<string, unknown> = {};
  for (const [key, value] of entries) {
    const field = Object.hasOwn(fields, key) ? fields[key] : undefined;
    if (IDENTITY_KEYS.includes(key) || !field) throw new Error(`A ${node.kind} has no editable field ${key}`);
    const parsed = field.safeParse(value);
    if (!parsed.success) throw new Error(`Invalid ${key}: ${parsed.error.message}`);
    if (key === 'transform') requireTransform(parsed.data as Transform);
    if (key === 'assetId') {
      const asset = Object.hasOwn(doc.assets, parsed.data as string) ? doc.assets[parsed.data as string] : undefined;
      if (!asset || asset.kind !== 'model') throw new Error(`Not a known model asset: ${String(parsed.data)}`);
    }
    // The parsed value is what the schema keeps, so what is stored is what a reload would read back.
    clean[key] = copyPlain(parsed.data);
  }
  const shot = shotId === null ? null : requireShot(doc, shotId);
  const losesModifier = node.kind === 'light' && 'lightType' in clean && !MODIFIER_LAMPS.includes(clean.lightType as LightType);
  if (node.kind === 'light' && clean.modifier != null && !MODIFIER_LAMPS.includes((clean.lightType as LightType | undefined) ?? node.lightType)) {
    throw new Error(`A ${String(clean.lightType ?? node.lightType)} light cannot hold a modifier`);
  }
  const writes: Record<string, unknown> = {};
  const overrideWrites: Record<string, unknown> = {};
  // A wall is no taller than the bounds (M3 Task 5b).
  if (node.kind === 'wall' && typeof clean.height === 'number') clean.height = Math.min(clean.height, doc.bounds.height);
  if (node.kind === 'wall') requireWallShape({ start: (clean.start as WallNode['start'] | undefined) ?? node.start, end: (clean.end as WallNode['end'] | undefined) ?? node.end });
  const nodeFields = node as unknown as Record<string, unknown>;
  const existing = shot && Object.hasOwn(shot.overrides, id) ? (shot.overrides[id] as Record<string, unknown>) : undefined;
  for (const [key, value] of Object.entries(withSensorRule(node, clean))) {
    const override = shot && node.kind !== 'wall' && isOverridable(key);
    // A value equal to the one already there is no edit (no undo step): a browser can send the same pick twice, and a new object with the
    // same data would otherwise count as a change.
    if (override ? existing !== undefined && Object.hasOwn(existing, key) && samePlain(existing[key], value) : samePlain(nodeFields[key], value)) continue;
    (override ? overrideWrites : writes)[key] = value;
  }
  Object.assign(node, writes);
  if ('size' in writes) liftPanel(doc, node);
  if (node.kind === 'light' && (losesModifier || (Object.hasOwn(writes, 'modifier') && writes.modifier === null))) {
    node.modifier = null;
    dropOverrideKey(doc, id, 'modifier');
    // A shot's own modifier written by this same patch is dropped with the rest.
    delete overrideWrites.modifier;
  }
  if (shot && Object.keys(overrideWrites).length > 0) {
    shot.overrides[id] = { ...(Object.hasOwn(shot.overrides, id) ? shot.overrides[id] : undefined), ...overrideWrites };
  }
}

/**
 * Sets a node's transform (in the shot when `shotId` is not null). An aimed light or camera (M3 spec 7.6) stays aimed: when the rotation is
 * the one it had, the rotation is computed from the new position and the target (its heading kept); when it is already aimed at the
 * target from the new position (a drag that turned it as it went, whose heading straight above or at the target is the one the drag left
 * it with), it is stored as it is. Any other rotation is a direct turn: an aimed node stays locked on its target (aim-lock design
 * 2026-12-01, rule 1), so the turn is ignored and the rotation aimed from the (new) position, its heading kept; only `setTarget(…, null)`
 * (Release aim) frees it. Target and position are taken as seen in the shot.
 *
 * A move is held inside the scene's bounds (M3 Task 5b): a position that changes is put at the nearest point inside them, in the world (a
 * sun or moon is exempt). A transform that keeps the position (a turn, a scale) leaves it as it is, even outside, and so does a move for each
 * axis it leaves alone (in the world). `onFloor` (To floor): the height is where the geometry rests on the floor, not held (see `PlaceOptions`).
 */
export function setTransform(doc: SceneDocument, shotId: string | null, id: string, t: Transform, { onFloor = false }: PlaceOptions = {}): void {
  const seen = resolveNode(doc, shotId, id);
  if (seen.kind !== 'wall' && !inSky(seen)) {
    // Checked before it is held, so an infinite position is refused rather than put at the edge.
    requireTransform(t);
    const was = seen.transform.position;
    if (t.position.x !== was.x || t.position.y !== was.y || t.position.z !== was.z) {
      const before = parentToWorld(doc, shotId, seen.parentId, was);
      t = { ...t, position: clampLocalToBounds(doc, shotId, seen.parentId, t.position, { before, holdY: !onFloor }) };
    }
  }
  if (seen.kind === 'wall') {
    // A wall moves along the floor only (spec 7.5): by the change of its centre. Its height, turn and size are its own fields.
    requireTransform(t);
    const c = wallTransform(seen).position;
    const [dx, dz] = [t.position.x - c.x, t.position.z - c.z];
    if (dx !== 0 || dz !== 0) moveWall(doc, id, dx, dz);
    return;
  }
  const target = targetOf(seen);
  if (target === null || !hasTarget(seen)) return updateNode(doc, shotId, id, { transform: t });
  requireTransform(t);
  if (sameRotation(t.rotation, seen.transform.rotation)) {
    return updateNode(doc, shotId, id, { transform: { ...t, rotation: aimRotation(t.position, target, yawOfRotation(seen.transform.rotation)) } });
  }
  // Aimed with its own heading (which only matters straight above, below or at the target): kept, exactly as aimed.
  const aimedAsIs = aimRotation(t.position, target, yawOfRotation(t.rotation));
  if (sameRotation(t.rotation, aimedAsIs)) return updateNode(doc, shotId, id, { transform: { ...t, rotation: aimedAsIs } });
  updateNode(doc, shotId, id, { transform: { ...t, rotation: aimRotation(t.position, target, yawOfRotation(seen.transform.rotation)) } });
}

/**
 * Aims a light or camera at `target` (a point in its parent's space), or frees it (null: its rotation is kept). Aiming sets the rotation
 * from the position and the target (no roll; see `aimRotation`, which keeps a heading when the target is at the node or straight above or
 * below it: `fallbackYaw` when given, as a drag showed it, else the node's own). In a shot, the position is the shot's and both the target
 * and the rotation go to the shot's override, as other edits do. Aiming the base node also re-aims every shot that moves the node
 * (overrides its transform) but takes its target from the base, so no shot keeps a rotation aimed at the old target. A sun or moon is never
 * aimed: a no-op. Anything else is refused. The target is held inside the scene's bounds (a point outside goes to the nearest one inside).
 */
export function setTarget(doc: SceneDocument, shotId: string | null, id: string, target: Vec3 | null, fallbackYaw?: number): void {
  const node = requireNode(doc, id);
  if (node.kind === 'light' && node.lightType === 'sun') return;
  if (!isAimable(node)) throw new Error(`A ${node.kind} cannot be aimed`);
  if (target === null) return updateNode(doc, shotId, id, { target: null });
  for (const [axis, n] of Object.entries(target)) if (!Number.isFinite(n)) throw new Error(`Invalid target.${axis}: ${n}`);
  if (fallbackYaw !== undefined && !Number.isFinite(fallbackYaw)) throw new Error(`Invalid yaw: ${fallbackYaw}`);
  const resolved = resolveNode(doc, shotId, id);
  if (!hasTarget(resolved)) throw new Error(`A ${resolved.kind} cannot be aimed`);
  const seen = resolved.transform;
  // A target is held inside the scene's bounds, as a move is.
  const inside = clampLocalToBounds(doc, shotId, resolved.parentId, target);
  const at = { x: inside.x, y: inside.y, z: inside.z };
  const rotation = aimRotation(seen.position, at, fallbackYaw ?? yawOfRotation(seen.rotation));
  updateNode(doc, shotId, id, { target: at, transform: { ...copyTransform(seen), rotation } });
  if (shotId !== null) return;
  for (const shot of Object.values(doc.shots)) {
    const o = Object.hasOwn(shot.overrides, id) ? shot.overrides[id] : undefined;
    if (!o?.transform || o.target !== undefined) continue;
    o.transform.rotation = aimRotation(o.transform.position, at, yawOfRotation(o.transform.rotation));
  }
}

export function setVisible(doc: SceneDocument, shotId: string | null, id: string, visible: boolean): void {
  updateNode(doc, shotId, id, { visible });
}

export function setTitle(doc: SceneDocument, title: string): void {
  requireName(title);
  doc.metadata.title = title;
}

/** Stores `local` as the base transform. Keeping the world position is the caller's job. */
export function reparent(doc: SceneDocument, id: string, parentId: string | null, local: Transform): void {
  const node = requireNode(doc, id);
  requireTransform(local);
  if (node.kind === 'wall') throw new Error('A wall stands on the floor at the top level: it cannot be put under a parent');
  if (parentId !== null) {
    if (requireNode(doc, parentId).kind === 'wall') throw new Error('A wall cannot be a parent');
    if (parentId === id || isAncestor(doc, id, parentId)) throw new Error('Cannot parent a node under itself or its descendant');
  }
  node.parentId = parentId;
  node.transform = copyTransform(local);
  // A target is a point in the parent's space: under another parent it would mean another point, so the node is freed (its orientation is
  // the one `local` gives, as the caller keeps it).
  if (hasTarget(node)) node.target = null;
  for (const shot of Object.values(doc.shots)) {
    const o = Object.hasOwn(shot.overrides, id) ? shot.overrides[id] : undefined;
    if (!o || o.target === undefined) continue;
    delete o.target;
    if (Object.keys(o).length === 0) delete shot.overrides[id];
  }
}

/** How far Duplicate puts the copy from the original, along X (metres). */
const DUPLICATE_OFFSET_M = 0.5;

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
      // Offset by 0.5 m along +X; next to the edge of the bounds (where that would be held) along -X instead, so the copy does not land on
      // the original; held inside them either way.
      if (copy.kind === 'wall') {
        const ahead = clampWallMove(copy, DUPLICATE_OFFSET_M, 0, doc.bounds).dx;
        const dx = ahead === DUPLICATE_OFFSET_M ? ahead : clampWallMove(copy, -DUPLICATE_OFFSET_M, 0, doc.bounds).dx;
        copy.start.x += dx;
        copy.end.x += dx;
        return copy;
      }
      if (!inSky(copy)) {
        const p = copy.transform.position;
        const before = parentToWorld(doc, null, copy.parentId, p);
        const at = (dx: number) => {
          const moved = { ...p, x: p.x + dx };
          const held = clampLocalToBounds(doc, null, copy.parentId, moved, { before });
          return { held, free: held === moved };
        };
        const ahead = at(DUPLICATE_OFFSET_M);
        copy.transform.position = ahead.free ? ahead.held : at(-DUPLICATE_OFFSET_M).held;
      } else {
        copy.transform.position.x += DUPLICATE_OFFSET_M;
      }
      // An aimed copy stays aimed at the same target from where it stands.
      const target = targetOf(copy);
      if (target) copy.transform.rotation = aimRotation(copy.transform.position, target, yawOfRotation(copy.transform.rotation));
    } else if (copy.kind !== 'wall') {
      copy.parentId = idMap.get(copy.parentId as string) as string;
    }
    return copy;
  });
  for (const copy of copies) {
    doc.nodes[copy.id] = copy;
    doc.nodeOrder.push(copy.id);
  }
  // The copied children moved with their copied parent: each is held inside the bounds (the axes the move left alone are not).
  for (const sid of sourceIds.slice(1)) {
    const copy = doc.nodes[idMap.get(sid) as string];
    const original = requireNode(doc, sid);
    if (!copy || copy.kind === 'wall' || original.kind === 'wall' || inSky(copy)) continue;
    const before = parentToWorld(doc, null, original.parentId, original.transform.position);
    copy.transform.position = clampLocalToBounds(doc, null, copy.parentId, copy.transform.position, { before });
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

/** Ids of the assets that a model node or the environment uses. */
export function referencedAssetIds(doc: SceneDocument): string[] {
  const ids = new Set<string>();
  for (const node of Object.values(doc.nodes)) if (node.kind === 'model') ids.add(node.assetId);
  if (doc.environment.source.kind === 'asset') ids.add(doc.environment.source.assetId);
  return [...ids];
}

/** Adds an asset table entry; a no-op if that id is already present. */
export function addAsset(doc: SceneDocument, asset: AssetEntry): void {
  const parsed = AssetEntrySchema.safeParse(asset);
  if (!parsed.success) throw new Error(`Invalid asset: ${parsed.error.message}`);
  if (Object.hasOwn(doc.assets, asset.id)) return;
  doc.assets[asset.id] = copyPlain(parsed.data);
}

/** Removes asset entries that nothing refers to and returns their ids. */
export function pruneAssets(doc: SceneDocument): string[] {
  const used = new Set(referencedAssetIds(doc));
  const removed = Object.keys(doc.assets).filter((id) => !used.has(id));
  for (const id of removed) delete doc.assets[id];
  return removed;
}

export function setEnvironment(doc: SceneDocument, patch: Partial<Environment>): void {
  const merged = { ...copyPlain(doc.environment), ...copyPlain(patch) };
  const parsed = EnvironmentSchema.safeParse(merged);
  if (!parsed.success) throw new Error(`Invalid environment: ${parsed.error.message}`);
  const source = parsed.data.source;
  if (source.kind === 'asset') {
    const asset = Object.hasOwn(doc.assets, source.assetId) ? doc.assets[source.assetId] : undefined;
    if (!asset || asset.kind !== 'hdri') throw new Error(`Environment asset is not a known hdri: ${source.assetId}`);
  }
  doc.environment = parsed.data;
}

/**
 * Sets the scene's bounds (any of width, depth, height, in metres). A size smaller than the content needs (`minBoundsFor`) is raised to that
 * (and to the limits' minimum); returns the sizes that were raised, with what they were raised to. A size that is not a number, or above the
 * limit, is refused and nothing is written.
 */
export function setBounds(doc: SceneDocument, patch: Partial<Bounds>): Partial<Bounds> {
  const min = minBoundsFor(doc);
  const next: Bounds = { ...doc.bounds };
  const raised: Partial<Bounds> = {};
  for (const k of BOUNDS_DIMENSIONS) {
    const v = patch[k];
    if (v === undefined) continue;
    if (!Number.isFinite(v)) throw new Error(`Invalid ${k}: ${v}`);
    if (v < min[k]) raised[k] = min[k];
    next[k] = Math.max(v, min[k]);
  }
  const parsed = BoundsSchema.safeParse(next);
  if (!parsed.success) throw new Error(`Invalid bounds: ${parsed.error.message}`);
  doc.bounds = parsed.data;
  return raised;
}

/** Turns bounce light (M3 Task 5c) on or off for the scene. */
export function setBounce(doc: SceneDocument, on: boolean): void {
  if (typeof on !== 'boolean') throw new Error(`Invalid bounce: ${String(on)}`);
  doc.bounce = on;
}
