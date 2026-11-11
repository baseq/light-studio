import { createEmptyScene, newId } from '../core/schema/factory'
import { parseScene, serializeScene } from '../core/schema/parse'
import type { SceneDocument } from '../core/schema/types'
import { StorageError, type SceneStorage } from '../storage'

export const LAST_SCENE_KEY = 'light-studio:lastSceneId'

export type BootResult =
  | { kind: 'ready'; sceneId: string; doc: SceneDocument }
  | {
      kind: 'recovery'
      sceneId: string
      reason: 'not-json' | 'invalid' | 'newer-version'
      message: string
      rawText: string
    }

function rememberScene(sceneId: string): void {
  try {
    localStorage.setItem(LAST_SCENE_KEY, sceneId)
  } catch {
    // The last-scene pointer is a convenience; the scene itself is safe in storage.
  }
}

function lastSceneId(): string | null {
  try {
    return localStorage.getItem(LAST_SCENE_KEY)
  } catch {
    return null
  }
}

/** Creates, stores and remembers a new empty scene. */
export async function createScene(storage: SceneStorage, now: () => number): Promise<BootResult> {
  const sceneId = newId()
  const doc = createEmptyScene('Untitled scene', now())
  await storage.write({ id: sceneId, title: doc.metadata.title, modified: doc.metadata.modified }, serializeScene(doc))
  rememberScene(sceneId)
  return { kind: 'ready', sceneId, doc }
}

/** Reads and parses a stored scene. A damaged file yields `recovery` and nothing is written. */
export async function openScene(storage: SceneStorage, sceneId: string): Promise<BootResult> {
  const rawText = await storage.read(sceneId)
  const parsed = parseScene(rawText)
  if (!parsed.ok) return { kind: 'recovery', sceneId, reason: parsed.reason, message: parsed.message, rawText }
  rememberScene(sceneId)
  return { kind: 'ready', sceneId, doc: parsed.doc }
}

export async function bootScene(storage: SceneStorage, now: () => number): Promise<BootResult> {
  const last = lastSceneId()
  if (last !== null) {
    try {
      return await openScene(storage, last)
    } catch (e) {
      if (!(e instanceof StorageError && e.code === 'not-found')) throw e
    }
  }
  return createScene(storage, now)
}
