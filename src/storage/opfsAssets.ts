import { ASSET_ID, StorageError, toStorageError, type AssetStorage } from './types'

function isNotFound(e: unknown): boolean {
  return typeof e === 'object' && e !== null && (e as { name?: unknown }).name === 'NotFoundError'
}

/** Blobs live at `assets/<id>` under the OPFS root. */
export function createOpfsAssets(root: FileSystemDirectoryHandle): AssetStorage {
  let queue: Promise<unknown> = Promise.resolve()
  // Serialises puts and removes of the same store so a remove never lands inside a put.
  const exclusive = <T>(task: () => Promise<T>): Promise<T> => {
    const run = queue.then(task, task)
    queue = run.catch(() => undefined)
    return run
  }
  const dir = () => root.getDirectoryHandle('assets', { create: true })
  const checked = (id: string) => {
    if (!ASSET_ID.test(id)) throw new StorageError('not-found', `Not an asset id: ${id}`)
    return id
  }

  async function exists(id: string): Promise<boolean> {
    try {
      await (await dir()).getFileHandle(checked(id))
      return true
    } catch (e) {
      if (isNotFound(e) || (e instanceof StorageError && e.code === 'not-found')) return false
      throw toStorageError(e)
    }
  }

  return {
    has: exists,
    put(id, data) {
      return exclusive(async () => {
        let created = false
        try {
          checked(id)
          if (await exists(id)) return
          const d = await dir()
          const handle = await d.getFileHandle(id, { create: true })
          created = true
          // The browser keeps the old (empty) file until close() succeeds, so a failed write leaves no partial blob.
          const w = await handle.createWritable()
          try {
            await w.write(data)
            await w.close()
          } catch (e) {
            await w.abort().catch(() => undefined)
            throw e
          }
        } catch (e) {
          // The empty file this call created must not make has() true.
          if (created) await (await dir()).removeEntry(id).catch(() => undefined)
          throw toStorageError(e)
        }
      })
    },
    async get(id) {
      try {
        return await (await (await dir()).getFileHandle(checked(id))).getFile()
      } catch (e) {
        if (isNotFound(e) || (e instanceof StorageError && e.code === 'not-found')) throw new StorageError('not-found', `Asset ${id} not found`)
        throw toStorageError(e)
      }
    },
    remove(id) {
      return exclusive(async () => {
        try {
          await (await dir()).removeEntry(checked(id))
        } catch (e) {
          if (isNotFound(e) || (e instanceof StorageError && e.code === 'not-found')) return
          throw toStorageError(e)
        }
      })
    },
    async list() {
      try {
        const out: string[] = []
        const iter = (await dir()) as unknown as AsyncIterable<[string, FileSystemHandle]>
        for await (const [name, handle] of iter) if (handle.kind === 'file' && ASSET_ID.test(name)) out.push(name)
        return out
      } catch (e) {
        throw toStorageError(e)
      }
    },
  }
}
