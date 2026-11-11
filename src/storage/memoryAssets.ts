import { forgetMark } from './assetMarks'
import { assertAssetId, StorageError, type AssetStorage } from './types'

/** Assets held in memory for a session that has no device storage. */
export function createMemoryAssets(now: () => number = Date.now): AssetStorage {
  const blobs = new Map<string, { blob: Blob; stored: number }>()
  const find = (id: string) => {
    const r = blobs.get(id)
    if (!r) throw new StorageError('not-found', `Asset ${id} not found`)
    return r
  }
  return {
    async has(id) {
      return blobs.has(id)
    },
    async put(id, data) {
      assertAssetId(id)
      // Storing a blob again (a re-import) also renews it: it is in use, so its collection wait starts over.
      blobs.set(id, { blob: blobs.get(id)?.blob ?? data, stored: now() })
      forgetMark(id)
    },
    async get(id) {
      return find(id).blob
    },
    async remove(id) {
      blobs.delete(id)
    },
    async list() {
      return [...blobs.keys()]
    },
    async storedAt(id) {
      return find(id).stored
    },
  }
}
