import { createStore, del, get, keys, set } from 'idb-keyval'
import { StorageError, toStorageError, type AssetStorage } from './types'

/** A separate database from the scenes: adding an object store to the existing one would need a version upgrade. */
export function createIdbAssets(): AssetStorage {
  const store = createStore('light-studio-assets', 'assets')
  const has = (id: string) =>
    store(
      'readonly',
      (s) =>
        new Promise<boolean>((resolve, reject) => {
          const r = s.count(id)
          r.onsuccess = () => resolve(r.result > 0)
          r.onerror = () => reject(r.error)
        }),
    )
  return {
    has,
    async put(id, data) {
      try {
        if (await has(id)) return
        await set(id, data, store)
      } catch (e) {
        throw toStorageError(e)
      }
    },
    async get(id) {
      const b = await get<Blob>(id, store)
      if (!b) throw new StorageError('not-found', `Asset ${id} not found`)
      return b
    },
    async remove(id) {
      await del(id, store)
    },
    async list() {
      return (await keys<string>(store)).filter((k) => typeof k === 'string')
    },
  }
}
