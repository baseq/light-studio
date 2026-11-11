import { StorageError, type AssetStorage } from './types'

/** Assets held in memory for a session that has no device storage. */
export function createMemoryAssets(): AssetStorage {
  const blobs = new Map<string, Blob>()
  return {
    async has(id) {
      return blobs.has(id)
    },
    async put(id, data) {
      if (!blobs.has(id)) blobs.set(id, data)
    },
    async get(id) {
      const b = blobs.get(id)
      if (!b) throw new StorageError('not-found', `Asset ${id} not found`)
      return b
    },
    async remove(id) {
      blobs.delete(id)
    },
    async list() {
      return [...blobs.keys()]
    },
  }
}
