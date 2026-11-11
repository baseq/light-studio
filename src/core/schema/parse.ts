import { SCENE_VERSION, SceneDocumentSchema } from './types';
import type { SceneDocument } from './types';

export type ParseResult =
  | { ok: true; doc: SceneDocument }
  | { ok: false; reason: 'not-json' | 'invalid' | 'newer-version'; message: string };

/** Each entry upgrades a document from version N to N + 1. Empty until version 2 exists. */
const migrations: Record<number, (old: unknown) => unknown> = {};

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
  for (const [key, shot] of Object.entries(doc.shots)) {
    if (shot.id !== key) return `shot key ${key} does not match its id`;
    if (shot.cameraId !== null && !Object.hasOwn(doc.nodes, shot.cameraId)) {
      return `shot ${key} refers to a missing camera ${shot.cameraId}`;
    }
    for (const nodeId of Object.keys(shot.overrides)) {
      if (!Object.hasOwn(doc.nodes, nodeId)) return `shot ${key} overrides a missing node ${nodeId}`;
    }
  }
  return null;
}

function sameKeys(order: string[], keys: string[]): boolean {
  return order.length === keys.length && new Set(order).size === order.length && order.every((k) => keys.includes(k));
}

function hasProtoKey(raw: unknown): boolean {
  const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;
  const doc = raw as Record<string, unknown>;
  const records: unknown[] = [doc.nodes, doc.shots];
  if (isObj(doc.shots)) {
    for (const shot of Object.values(doc.shots)) if (isObj(shot)) records.push(shot.overrides);
  }
  return records.some((r) => isObj(r) && Object.hasOwn(r, '__proto__'));
}

export function parseScene(text: string): ParseResult {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    return { ok: false, reason: 'not-json', message: e instanceof Error ? e.message : 'Not valid JSON' };
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return invalid('Scene must be a JSON object');

  let version = (raw as { version?: unknown }).version;
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 1) {
    return invalid('Missing or invalid scene version');
  }
  if (version > SCENE_VERSION) {
    return { ok: false, reason: 'newer-version', message: `Scene version ${version} is newer than supported version ${SCENE_VERSION}` };
  }
  while (version < SCENE_VERSION) {
    const migrate = migrations[version];
    if (!migrate) return invalid(`No migration from version ${version}`);
    raw = migrate(raw);
    version += 1;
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
