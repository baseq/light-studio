import { parseScene } from '../core/schema/parse'
import { referencedAssetIds } from '../core/scene/edit'
import type { AppStorage } from './types'

/**
 * Removes every stored blob that no scene refers to and returns the removed ids.
 * Safe against losing data: if anything needed to know what is in use cannot be read, nothing is removed.
 * A summary without `assetIds` (M0, or a tab running older code) is unknown, so that scene is read and parsed.
 */
export async function removeUnreferencedAssets(storage: AppStorage): Promise<string[]> {
  // Blobs first: one stored after this listing is never a candidate, even if no scene refers to it yet.
  const stored = await storage.assets.list()
  const summaries = await storage.scenes.list() // a failure here rejects, removing nothing
  const used = new Set<string>()
  for (const summary of summaries) {
    if (summary.assetIds) {
      for (const id of summary.assetIds) used.add(id)
      continue
    }
    let text: string
    try {
      text = await storage.scenes.read(summary.id)
    } catch {
      return []
    }
    const parsed = parseScene(text)
    if (!parsed.ok) return []
    for (const id of referencedAssetIds(parsed.doc)) used.add(id)
  }
  const removed: string[] = []
  for (const id of stored) {
    if (used.has(id)) continue
    await storage.assets.remove(id)
    removed.push(id)
  }
  return removed
}
