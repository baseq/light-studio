import { parseScene } from '../core/schema/parse'
import { referencedAssetIds } from '../core/scene/edit'
import type { AppStorage } from './types'

/** How long a blob must stay unreferenced, and how long it must have been stored, before it is deleted. */
export const ASSET_GC_WAIT_MS = 24 * 60 * 60 * 1000
export const ASSET_GC_MARKS_KEY = 'light-studio:assetGcMarks'
export const ASSET_GC_LAST_RUN_KEY = 'light-studio:assetGcLastRun'

type Marks = Record<string, number>

/** Null: localStorage cannot be read, so nothing may be removed. An unparsable value is replaced by fresh marks. */
function loadMarks(): Marks | null {
  let raw: string | null
  try {
    raw = localStorage.getItem(ASSET_GC_MARKS_KEY)
  } catch {
    return null
  }
  if (raw === null) return {}
  try {
    const v: unknown = JSON.parse(raw)
    if (typeof v === 'object' && v !== null && !Array.isArray(v) && Object.values(v).every((t) => typeof t === 'number' && Number.isFinite(t))) return { ...(v as Marks) }
  } catch {
    // fall through to fresh marks
  }
  return {}
}

function saveMarks(marks: Marks): boolean {
  try {
    localStorage.setItem(ASSET_GC_MARKS_KEY, JSON.stringify(marks))
    return true
  } catch {
    return false
  }
}

/**
 * Removes blobs that no scene refers to and returns the removed ids. Deliberately slow and distrustful:
 * - Summaries are not trusted (they can be stale, and other tabs hold unsaved imports and undo history), so every
 *   scene is read and parsed. A scene refers to every key of its asset table and every asset its nodes or environment use.
 * - If listing scenes fails, or any scene cannot be read or parsed, or the marks cannot be stored, nothing is removed.
 * - A blob is deleted only after it has been seen unreferenced on two runs at least ASSET_GC_WAIT_MS apart and was
 *   itself stored at least that long ago, so an import whose scene is not saved yet is never taken.
 */
export async function removeUnreferencedAssets(storage: AppStorage, now: number): Promise<string[]> {
  const stored = await storage.assets.list()
  const summaries = await storage.scenes.list() // a failure rejects, removing nothing
  const used = new Set<string>()
  for (const { id } of summaries) {
    const parsed = await storage.scenes.read(id).then(parseScene, () => null)
    if (!parsed || !parsed.ok) {
      console.warn(`Asset cleanup skipped: scene ${id} could not be read`)
      return []
    }
    for (const a of Object.keys(parsed.doc.assets)) used.add(a)
    for (const a of referencedAssetIds(parsed.doc)) used.add(a)
  }

  const old = loadMarks()
  if (!old) return []
  const marks: Marks = {}
  const doomed: string[] = []
  for (const id of stored) {
    if (used.has(id)) continue
    const first = old[id]
    if (first === undefined) {
      marks[id] = now
      continue
    }
    marks[id] = first
    if (now - first < ASSET_GC_WAIT_MS) continue
    const at = await storage.assets.storedAt(id).catch(() => now)
    if (now - at >= ASSET_GC_WAIT_MS) doomed.push(id)
  }
  for (const id of doomed) delete marks[id]
  if (!saveMarks(marks)) return []

  const removed: string[] = []
  for (const id of doomed) {
    await storage.assets.remove(id)
    removed.push(id)
  }
  return removed
}
