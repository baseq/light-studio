import { createStore, del, entries, get, keys, set } from 'idb-keyval'
import { byNewest, StorageError, toStorageError, type SceneStorage, type SceneSummary } from './types'

type Record = { summary: SceneSummary; text: string }

export function createIdbStorage(): SceneStorage {
  const store = createStore('light-studio', 'scenes')
  return {
    async list() {
      const all = await entries<string, Record>(store)
      return all.map(([, r]) => r.summary).sort(byNewest)
    },
    async listIds() {
      return (await keys<string>(store)).filter((k) => typeof k === 'string')
    },
    async read(id) {
      const r = await get<Record>(id, store)
      if (!r) throw new StorageError('not-found', `Scene ${id} not found`)
      return r.text
    },
    async write(summary, text) {
      try {
        await set(summary.id, { summary, text } satisfies Record, store)
      } catch (e) {
        throw toStorageError(e)
      }
    },
    async remove(id) {
      await del(id, store)
    },
  }
}
