import { createStore, del, get, keys, set } from 'idb-keyval'
import { forgetMark } from './assetMarks'
import { assertAssetId, StorageError, toStorageError, type AssetStorage } from './types'

type Record = { blob: Blob; stored: number }

/**
 * A separate database from the scenes: adding an object store to the existing one would need a version upgrade.
 * Values are `{ blob, stored }`. A bare Blob (an earlier value format) is read as stored at 0; that is acceptable
 * only because no IndexedDB asset store has shipped to users yet.
 */
/** The app's asset database. */
export const IDB_ASSETS_DATABASE = 'light-studio-assets'

/** As for scenes, `close()` closes the connection so the database can be deleted (the storage is not usable afterwards). */
export function createIdbAssets(now: () => number = Date.now, database: string = IDB_ASSETS_DATABASE): AssetStorage & { close(): Promise<void> } {
  const store = createStore(database, 'assets')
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
    close: () => store('readonly', (s) => s.transaction.db.close()),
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
        // Storing a blob again (a re-import) renews its stored time: it is in use, so its collection wait starts over.
        const existing = (await has(id)) ? await record(id) : undefined
        await set(id, { blob: existing?.blob ?? data, stored: now() } satisfies Record, store)
        forgetMark(id)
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
