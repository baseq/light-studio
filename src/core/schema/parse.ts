import { DEFAULT_ENVIRONMENT } from './factory';
import { LIGHT_ONLY_OVERRIDE_KEYS, SCENE_VERSION, SceneDocumentSchema } from './types';
import type { SceneDocument } from './types';

export type ParseResult =
  | { ok: true; doc: SceneDocument }
  | { ok: false; reason: 'not-json' | 'invalid' | 'newer-version'; message: string };

/** Each entry upgrades a document from version N to N + 1; the loop stamps N + 1 on the result. */
export type Migrations = Readonly<Record<number, (old: unknown) => unknown>>;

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
    return { ...doc, nodes: migrated, assets: {}, environment: { ...DEFAULT_ENVIRONMENT, source: { ...DEFAULT_ENVIRONMENT.source } } };
  },
};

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
  for (const [key, shot] of Object.entries(doc.shots)) {
    if (shot.id !== key) return `shot key ${key} does not match its id`;
    if (shot.cameraId !== null && !Object.hasOwn(doc.nodes, shot.cameraId)) {
      return `shot ${key} refers to a missing camera ${shot.cameraId}`;
    }
    for (const nodeId of Object.keys(shot.overrides)) {
      const target = Object.hasOwn(doc.nodes, nodeId) ? doc.nodes[nodeId] : undefined;
      if (!target) return `shot ${key} overrides a missing node ${nodeId}`;
      const override = shot.overrides[nodeId] as Record<string, unknown>;
      if (target.kind !== 'light' && LIGHT_ONLY_OVERRIDE_KEYS.some((k) => override[k] !== undefined)) {
        return `shot ${key} overrides a light-only field of ${nodeId}`;
      }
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
