import { sunAnglesOf, sunPositionFor } from '../light/sunAngles';
import { DEFAULT_BOUNDS, fitBounds } from '../scene/bounds';
import { JOIN_EPSILON_M, wallLength } from '../scene/walls';
import { EXPOSURE_SHIFT_V4, freshEnvironment, V2_DEFAULT_EXPOSURE_EV } from './factory';
import { CAMERA_OVERRIDABLE_KEYS, LIGHT_ONLY_OVERRIDE_KEYS, MODIFIER_LAMPS, NODE_FIELD_SCHEMAS, SCENE_VERSION, SceneDocumentSchema } from './types';
import type { SceneDocument } from './types';

export type ParseResult =
  | { ok: true; doc: SceneDocument }
  | { ok: false; reason: 'not-json' | 'invalid' | 'newer-version'; message: string };

/** Each entry upgrades a document from version N to N + 1; the loop stamps N + 1 on the result. */
export type Migrations = Readonly<Record<number, (old: unknown) => unknown>>;

/**
 * The exposure range migration 3 -> 4 clamps to: the viewer's range when version 4 shipped, written out so that a later change of the live
 * range (MIN_EV / MAX_EV) cannot change what a shipped migration gives. Every M1 exposure (-6 to 20, raised by 0.79) lies inside it.
 */
export const V4_EXPOSURE_RANGE = Object.freeze({ min: -6, max: 24 });

/**
 * The soft box migration 9 -> 10 fits to an old `softbox` light it converts (its width and height then set from the light's): the default
 * soft box of version 10 (src/core/light/modifiers/softbox.ts `SOFTBOX_DEFAULTS`) with its body hidden, so the picture does not change.
 * Written out, like `V4_EXPOSURE_RANGE`, so that a later change of the live defaults cannot change what a shipped migration gives.
 */
export const V10_CONVERTED_BOX = Object.freeze({
  kind: 'softbox',
  enabled: true,
  shape: 'rectangle',
  widthCm: 90,
  heightCm: 120,
  depthCm: 45,
  keepAspect: false,
  frontDiffusion: true,
  innerDiffusion: true,
  diffusionStrength: 1,
  interior: 'silver',
  reflectiveEfficiency: 0.9,
  grid: false,
  gridDeg: 40,
  spillControl: 1,
  rollDeg: 0,
  showBody: false,
} as const);

/** Stops the converted box's two diffusion layers lose at full strength (inner baffle ½, front 1), as version 10 shipped. */
const V10_DIFFUSION_STOPS = 1.5;

/**
 * The output factor of a converted box `widthCm` x `heightCm` as version 10 shipped it (src/core/light/modifiers/softbox.ts
 * `softboxOutputFactor` of `V10_CONVERTED_BOX` at that size): the share of the lamp's lumens leaving the front, about 0.318 at 90 x 120 cm.
 * Migration 9 -> 10 divides a converted light's lumens by its own box's factor, so the light leaving the box is what the old soft box gave.
 * Written out (the closed form at the converted box's depth, lining and diffusion; no grid) for the same reason as `V10_CONVERTED_BOX`:
 * - interior: the rectangle's opening of hydraulic radius r = 2·area / perimeter, at depth d, with the lining's efficiency ρ, keeps
 *   direct + (1 − direct)·ρ·p / (1 − ρ·(1 − p)), with direct = r² / (r² + d²) and p = r / (r + 2d);
 * - diffusion: the inner baffle and the front at full strength lose 1.5 stops.
 */
export function v10BoxFactor(widthCm: number, heightCm: number): number {
  const w = widthCm / 100;
  const h = heightCm / 100;
  const d = V10_CONVERTED_BOX.depthCm / 100;
  const rho = V10_CONVERTED_BOX.reflectiveEfficiency;
  const r = (2 * (w * h)) / (2 * (w + h));
  const direct = (r * r) / (r * r + d * d);
  const exit = r / (r + 2 * d);
  const interior = Math.min(1, direct + (1 - direct) * ((rho * exit) / (1 - rho * (1 - exit))));
  return interior * Math.pow(2, -V10_DIFFUSION_STOPS);
}

/** Which old soft boxes migration 9 -> 10 converts (metres): the larger side at least 0.6 m, both sides within the soft box's 0.2–2 m. */
const V10_CONVERT_MIN_LARGER_SIDE_M = 0.6;
const V10_BOX_SIDE_M = Object.freeze({ min: 0.2, max: 2 });

const MIGRATIONS: Migrations = {
  // 1 -> 2: node kinds, the asset table and the environment block.
  1: (old) => {
    const doc = old as Record<string, unknown>;
    const nodes = doc.nodes;
    const migrated =
      typeof nodes === 'object' && nodes !== null && !Array.isArray(nodes)
        ? Object.fromEntries(
            Object.entries(nodes).map(([key, n]) => [
              key,
              typeof n === 'object' && n !== null && (n as { kind?: unknown }).kind === 'prop'
                ? { surface: 'paint', castShadow: true, receiveShadow: true, ...n }
                : n,
            ]),
          )
        : nodes;
    // The environment as version 2 created it: its default exposure was EV 8 (migration 3 raises it like any stored exposure).
    return { ...doc, nodes: migrated, assets: {}, environment: { ...freshEnvironment(), exposureEv: V2_DEFAULT_EXPOSURE_EV } };
  },
  // 2 -> 3: a sun shines from its position toward the origin, and its rotation is no longer used. Each sun (and each shot's override of
  // its transform) is moved to where its rotation said the light came from, at the same distance from the origin (5 m if under 1 m).
  2: (old) => {
    const doc = old as Record<string, unknown>;
    if (!isRecord(doc.nodes)) return doc;
    const suns = new Set(Object.entries(doc.nodes).filter(([, n]) => isRecord(n) && n.kind === 'light' && n.lightType === 'sun').map(([key]) => key));
    const nodes = Object.fromEntries(Object.entries(doc.nodes).map(([key, n]) => [key, suns.has(key) && isRecord(n) ? { ...n, transform: placeSun(n.transform) } : n]));
    const shots = isRecord(doc.shots)
      ? Object.fromEntries(
          Object.entries(doc.shots).map(([key, shot]) => {
            if (!isRecord(shot) || !isRecord(shot.overrides)) return [key, shot];
            const overrides = Object.fromEntries(
              Object.entries(shot.overrides).map(([id, o]) => [id, suns.has(id) && isRecord(o) && o.transform !== undefined ? { ...o, transform: placeSun(o.transform) } : o]),
            );
            return [key, { ...shot, overrides }];
          }),
        )
      : doc.shots;
    return { ...doc, nodes, shots };
  },
  // 3 -> 4: cameras arrive (none is active yet), and the exposure constant changes from 1.2 to 0.694. Raising the stored EV by
  // log2(1.2 / 0.694) keeps 1 / (constant * 2^EV) the same, so every scene renders as before (clamped to the field's range).
  3: (old) => {
    const doc = old as Record<string, unknown>;
    const env = doc.environment;
    const environment =
      isRecord(env) && typeof env.exposureEv === 'number' && Number.isFinite(env.exposureEv)
        ? { ...env, exposureEv: Math.min(V4_EXPOSURE_RANGE.max, Math.max(V4_EXPOSURE_RANGE.min, env.exposureEv + EXPOSURE_SHIFT_V4)) }
        : env;
    return { ...doc, environment, activeCameraId: null };
  },
  // 4 -> 5: gels. Every light gets no gel, so it looks as before; nothing else changes.
  4: (old) => {
    const doc = old as Record<string, unknown>;
    if (!isRecord(doc.nodes)) return doc;
    const nodes = Object.fromEntries(Object.entries(doc.nodes).map(([key, n]) => [key, isRecord(n) && n.kind === 'light' ? { ...n, gel: { kind: 'none' } } : n]));
    return { ...doc, nodes };
  },
  // 5 -> 6: targets (M3 aiming). Every light and camera is free (no target), so it keeps the rotation it has; nothing else changes.
  5: (old) => {
    const doc = old as Record<string, unknown>;
    if (!isRecord(doc.nodes)) return doc;
    const nodes = Object.fromEntries(
      Object.entries(doc.nodes).map(([key, n]) => [key, isRecord(n) && (n.kind === 'light' || n.kind === 'camera') ? { ...n, target: null } : n]),
    );
    return { ...doc, nodes };
  },
  // 6 -> 7: walls (M3 Task 5). A new node kind: a scene saved before has none, so nothing changes but the version.
  6: (old) => old,
  // 7 -> 8: bounds (M3 Task 5b). Fitted to the content (`fitBounds`: the default, enlarged to hold everything with 1 m to spare), so no
  // object is outside them; nothing else changes. A document too malformed to measure gets the default and is left for validation to reject.
  7: (old) => {
    const doc = old as Record<string, unknown>;
    let bounds: unknown;
    try {
      bounds = fitBounds(doc as unknown as SceneDocument);
    } catch {
      bounds = { ...DEFAULT_BOUNDS };
    }
    return { ...doc, bounds };
  },
  // 8 -> 9: bounce light (M3 Task 5c). A scene saved before keeps the look it had: bounce light off (`bounce: false`; a new scene has it on).
  // Bounce boards and diffusion frames are new node kinds, of which it has none. Nothing else changes.
  8: (old) => ({ ...(old as Record<string, unknown>), bounce: false }),
  // 9 -> 10: light modifiers. The `softbox` light type is gone: an old soft box of a soft box's size (`convertsToBox`) becomes a monolight
  // with a soft box of its size fitted, its body hidden and its lumens divided by the box's output factor, so the light leaving the box is
  // what it was. It does not cast (castShadow false, and any shot's castShadow override dropped): an old soft box never cast a shadow, so
  // the look does not change. Any other becomes a panel, unchanged. Shot overrides of a converted light follow: a width or height becomes a
  // modifier override of that size, and the shot's lumens (its own, or the base light's when only the size is overridden) are divided by
  // the shot's box's factor. Every other light gets no modifier.
  9: (old) => {
    const doc = old as Record<string, unknown>;
    if (!isRecord(doc.nodes)) return doc;
    const converted = new Map<string, { width: number; height: number; intensity: unknown }>();
    const nodes = Object.fromEntries(
      Object.entries(doc.nodes).map(([key, n]) => {
        if (!isRecord(n) || n.kind !== 'light') return [key, n];
        if (n.lightType !== 'softbox') return [key, { ...n, modifier: null }];
        if (!convertsToBox(n.width, n.height)) return [key, { ...n, lightType: 'panel', modifier: null }];
        const box = convertedBox(n.width as number, n.height as number);
        converted.set(key, { width: n.width as number, height: n.height as number, intensity: n.intensity });
        return [key, { ...n, lightType: 'mono', intensity: throughBox(n.intensity, box), castShadow: false, modifier: box }];
      }),
    );
    const shots = isRecord(doc.shots)
      ? Object.fromEntries(
          Object.entries(doc.shots).map(([key, shot]) => {
            if (!isRecord(shot) || !isRecord(shot.overrides)) return [key, shot];
            const overrides = Object.fromEntries(
              Object.entries(shot.overrides).map(([id, o]) => {
                const base = converted.get(id);
                if (!base || !isRecord(o)) return [id, o];
                const { width, height, castShadow, ...rest } = o;
                void castShadow; // dropped: a converted box does not cast, in any shot
                const out: Record<string, unknown> = { ...rest };
                const resized = width !== undefined || height !== undefined;
                // The shot's box: its own size when it overrides one, else the base light's.
                const box = convertedBox(typeof width === 'number' ? width : base.width, typeof height === 'number' ? height : base.height);
                if (resized) out.modifier = box;
                // The shot's lumens (its own, or the base light's when it resizes the box only) through the shot's box.
                if (rest.intensity !== undefined) out.intensity = throughBox(rest.intensity, box);
                else if (resized && typeof base.intensity === 'number') out.intensity = throughBox(base.intensity, box);
                return [id, out];
              }),
            );
            return [key, { ...shot, overrides }];
          }),
        )
      : doc.shots;
    return { ...doc, nodes, shots };
  },
};

/** Whether migration 9 -> 10 makes an old soft box of this size (metres) a monolight with a box: see `V10_CONVERT_MIN_LARGER_SIDE_M`. */
function convertsToBox(width: unknown, height: unknown): boolean {
  if (typeof width !== 'number' || typeof height !== 'number') return false;
  const inRange = (v: number) => v >= V10_BOX_SIDE_M.min && v <= V10_BOX_SIDE_M.max;
  return inRange(width) && inRange(height) && Math.max(width, height) >= V10_CONVERT_MIN_LARGER_SIDE_M;
}

/** The lamp's lumens that send `lumens` out of `box` (a migration 9 -> 10 box): divided by the box's factor. Not a number: left as it is. */
function throughBox(lumens: unknown, box: { widthCm: number; heightCm: number }): unknown {
  return typeof lumens === 'number' ? lumens / v10BoxFactor(box.widthCm, box.heightCm) : lumens;
}

/**
 * The box fitted by migration 9 -> 10 to a light of this size (metres), in centimetres (rounded to a millionth, so 1.1 m is 110 cm, not
 * 110.00000000000001). A shot's override may give a side outside the box's range (the base light decided the conversion); it is clamped.
 */
function convertedBox(width: number, height: number): Record<string, unknown> & { widthCm: number; heightCm: number } {
  const cm = (m: number) => Math.round(Math.min(V10_BOX_SIDE_M.max, Math.max(V10_BOX_SIDE_M.min, m)) * 1e8) / 1e6;
  return { ...V10_CONVERTED_BOX, widthCm: cm(width), heightCm: cm(height) };
}

/** Where a sun saved before version 3 is moved by the migration: see migration 2. A malformed transform is left for validation to reject. */
const MIN_SUN_DISTANCE = 1;
const MIGRATED_SUN_DISTANCE = 5;

function placeSun(transform: unknown): unknown {
  if (!isRecord(transform) || !isRecord(transform.position) || !isRecord(transform.rotation)) return transform;
  const { x, y, z } = transform.position;
  const r = transform.rotation;
  const numbers = [x, y, z, r.x, r.y, r.z, r.w];
  if (!numbers.every((v) => typeof v === 'number' && Number.isFinite(v))) return transform;
  const [px, py, pz, qx, qy, qz, qw] = numbers as number[];
  const distance = Math.hypot(px!, py!, pz!);
  const { elevationDeg, azimuthDeg } = sunAnglesOf({ x: qx!, y: qy!, z: qz!, w: qw! });
  return { ...transform, position: sunPositionFor(elevationDeg, azimuthDeg, distance < MIN_SUN_DISTANCE ? MIGRATED_SUN_DISTANCE : distance) };
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

const invalid = (message: string): ParseResult => ({ ok: false, reason: 'invalid', message });

function checkIntegrity(doc: SceneDocument): string | null {
  const nodeIds = Object.keys(doc.nodes);
  if (!sameKeys(doc.nodeOrder, nodeIds)) return 'nodeOrder must list each node exactly once';
  if (!sameKeys(doc.shotOrder, Object.keys(doc.shots))) return 'shotOrder must list each shot exactly once';

  for (const [key, node] of Object.entries(doc.nodes)) {
    if (node.id !== key) return `node key ${key} does not match its id`;
    if (node.parentId !== null && !Object.hasOwn(doc.nodes, node.parentId)) {
      return `node ${key} has a missing parent ${node.parentId}`;
    }
    if (node.parentId !== null && doc.nodes[node.parentId]?.kind === 'wall') return `node ${key} is under a wall, which cannot be a parent`;
    if (node.kind === 'wall' && !(wallLength(node) >= JOIN_EPSILON_M)) return `wall ${key} has no length`;
  }
  for (const start of nodeIds) {
    const seen = new Set<string>();
    let cur: string | null = start;
    while (cur !== null) {
      if (seen.has(cur)) return `parent cycle through node ${cur}`;
      seen.add(cur);
      cur = Object.hasOwn(doc.nodes, cur) ? (doc.nodes[cur]?.parentId ?? null) : null;
    }
  }
  for (const [key, node] of Object.entries(doc.nodes)) {
    if (node.kind === 'model') {
      const problem = assetProblem(doc, node.assetId, 'model', `model ${key}`);
      if (problem) return problem;
    }
  }
  for (const [key, asset] of Object.entries(doc.assets)) {
    if (asset.id !== key) return `asset key ${key} does not match its id`;
  }
  if (doc.environment.source.kind === 'asset') {
    const problem = assetProblem(doc, doc.environment.source.assetId, 'hdri', 'the environment');
    if (problem) return problem;
  }
  if (doc.activeCameraId !== null) {
    const active = Object.hasOwn(doc.nodes, doc.activeCameraId) ? doc.nodes[doc.activeCameraId] : undefined;
    if (active?.kind !== 'camera') return `the active camera ${doc.activeCameraId} is not a camera node`;
  }
  for (const [key, shot] of Object.entries(doc.shots)) {
    if (shot.id !== key) return `shot key ${key} does not match its id`;
    if (shot.cameraId !== null && !Object.hasOwn(doc.nodes, shot.cameraId)) {
      return `shot ${key} refers to a missing camera ${shot.cameraId}`;
    }
    for (const nodeId of Object.keys(shot.overrides)) {
      const target = Object.hasOwn(doc.nodes, nodeId) ? doc.nodes[nodeId] : undefined;
      if (!target) return `shot ${key} overrides a missing node ${nodeId}`;
      if (target.kind === 'wall') return `shot ${key} overrides wall ${nodeId}: walls are the same in every shot`;
      const override = shot.overrides[nodeId] as Record<string, unknown>;
      if (target.kind !== 'light' && LIGHT_ONLY_OVERRIDE_KEYS.some((k) => override[k] !== undefined)) {
        return `shot ${key} overrides a light-only field of ${nodeId}`;
      }
      if (target.kind !== 'camera' && CAMERA_OVERRIDABLE_KEYS.some((k) => override[k] !== undefined)) {
        return `shot ${key} overrides a camera-only field of ${nodeId}`;
      }
      if (target.kind === 'light' && override.modifier != null && !MODIFIER_LAMPS.includes(target.lightType)) {
        return `shot ${key} gives light ${nodeId}, a ${target.lightType}, a modifier, which it cannot hold`;
      }
      const fields = NODE_FIELD_SCHEMAS[target.kind];
      const foreign = Object.keys(override).find((k) => override[k] !== undefined && !Object.hasOwn(fields, k));
      if (foreign) return `shot ${key} overrides ${foreign}, which a ${target.kind} does not have`;
    }
  }
  return null;
}

function assetProblem(doc: SceneDocument, assetId: string, kind: 'model' | 'hdri', who: string): string | null {
  const asset = Object.hasOwn(doc.assets, assetId) ? doc.assets[assetId] : undefined;
  if (!asset) return `${who} refers to a missing asset ${assetId}`;
  if (asset.kind !== kind) return `${who} refers to asset ${assetId}, which is not a ${kind}`;
  return null;
}

function sameKeys(order: string[], keys: string[]): boolean {
  return order.length === keys.length && new Set(order).size === order.length && order.every((k) => keys.includes(k));
}

function hasProtoKey(raw: unknown): boolean {
  const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;
  const doc = raw as Record<string, unknown>;
  const records: unknown[] = [doc.nodes, doc.shots, doc.assets];
  if (isObj(doc.shots)) {
    for (const shot of Object.values(doc.shots)) if (isObj(shot)) records.push(shot.overrides);
  }
  return records.some((r) => isObj(r) && Object.hasOwn(r, '__proto__'));
}

/** `migrations` is the shipped table; tests pass their own. */
export function parseScene(text: string, migrations: Migrations = MIGRATIONS): ParseResult {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    return { ok: false, reason: 'not-json', message: e instanceof Error ? e.message : 'Not valid JSON' };
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return invalid('Scene must be a JSON object');

  let version = (raw as { version?: unknown }).version;
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 0) {
    return invalid('Missing or invalid scene version');
  }
  if (version > SCENE_VERSION) {
    return { ok: false, reason: 'newer-version', message: `Scene version ${version} is newer than supported version ${SCENE_VERSION}` };
  }
  while (version < SCENE_VERSION) {
    const migrate = Object.hasOwn(migrations, version) ? migrations[version] : undefined;
    if (!migrate) return invalid(`No migration from version ${version}`);
    let next: unknown;
    try {
      next = migrate(raw);
    } catch (e) {
      return invalid(`Migration from version ${version} failed: ${e instanceof Error ? e.message : String(e)}`);
    }
    if (typeof next !== 'object' || next === null || Array.isArray(next)) return invalid(`Migration from version ${version} did not produce an object`);
    version += 1;
    raw = { ...next, version };
  }

  // z.record silently drops an own `__proto__` key; reject it instead of rewriting data.
  if (hasProtoKey(raw)) return invalid('Reserved key __proto__ is not allowed');

  const result = SceneDocumentSchema.safeParse(raw);
  if (!result.success) return invalid(result.error.message);
  const problem = checkIntegrity(result.data);
  if (problem) return invalid(problem);
  return { ok: true, doc: result.data };
}

export function serializeScene(doc: SceneDocument, modified?: number): string {
  const out = modified === undefined ? doc : { ...doc, metadata: { ...doc.metadata, modified } };
  return JSON.stringify(out);
}
