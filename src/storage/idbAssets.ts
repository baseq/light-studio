import { createStore, del, get, keys, set } from 'idb-keyval'
import { assertAssetId, StorageError, toStorageError, type AssetStorage } from './types'

type Record = { blob: Blob; stored: number }

/**
 * A separate database from the scenes: adding an object store to the existing one would need a version upgrade.
 * Values are `{ blob, stored }`. A bare Blob (an earlier value format) is read as stored at 0; that is acceptable
 * only because no IndexedDB asset store has shipped to users yet.
 */
export function createIdbAssets(now: () => number = Date.now): AssetStorage {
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
  const record = async (id: string): Promise<Record> => {
    let v: Blob | Record | undefined
    try {
      v = await get<Blob | Record>(id, store)
    } catch (e) {
      throw toStorageError(e)
    }
    if (!v) throw new StorageError('not-found', `Asset ${id} not found`)
    return v instanceof Blob ? { blob: v, stored: 0 } : v
  }
  return {
    async has(id) {
      try {
        return await has(id)
      } catch (e) {
        throw toStorageError(e)
      }
    },
    async put(id, data) {
      assertAssetId(id)
      try {
        if (await has(id)) return
        await set(id, { blob: data, stored: now() } satisfies Record, store)
      } catch (e) {
        throw toStorageError(e)
      }
    },
    async get(id) {
      return (await record(id)).blob
    },
    async remove(id) {
      try {
        await del(id, store)
      } catch (e) {
        throw toStorageError(e)
      }
    },
    async list() {
      try {
        return (await keys<string>(store)).filter((k) => typeof k === 'string')
      } catch (e) {
        throw toStorageError(e)
      }
    },
    async storedAt(id) {
      return (await record(id)).stored
    },
  }
}
