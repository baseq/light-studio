import { forgetMark } from './assetMarks'
import { assertAssetId, ASSET_ID, EMPTY_ASSET_ID, StorageError, toStorageError, type AssetStorage } from './types'

function isNotFound(e: unknown): boolean {
  return typeof e === 'object' && e !== null && (e as { name?: unknown }).name === 'NotFoundError'
}

/**
 * Blobs live at `assets/<id>`. Creating a file makes a zero-byte file at once and the data lands only on close(),
 * so a zero-size file is an interrupted put: it counts as absent (except for the empty input's own id).
 */
export function createOpfsAssets(root: FileSystemDirectoryHandle): AssetStorage {
  let queue: Promise<unknown> = Promise.resolve()
  // Serialises this tab's puts and removes so a remove never lands inside a put.
  const exclusive = <T>(task: () => Promise<T>): Promise<T> => {
    const run = queue.then(task, task)
    queue = run.catch(() => undefined)
    return run
  }
  const dir = () => root.getDirectoryHandle('assets', { create: true })
  const present = (id: string, file: File) => file.size > 0 || id === EMPTY_ASSET_ID

  /** The stored file, or null when absent, interrupted or not an asset id. */
  async function find(id: string): Promise<File | null> {
    if (!ASSET_ID.test(id)) return null
    try {
      const file = await (await (await dir()).getFileHandle(id)).getFile()
      return present(id, file) ? file : null
    } catch (e) {
      if (isNotFound(e)) return null
      throw toStorageError(e)
    }
  }
  const mustFind = async (id: string) => {
    const f = await find(id)
    if (!f) throw new StorageError('not-found', `Asset ${id} not found`)
    return f
  }

  return {
    async has(id) {
      return (await find(id)) !== null
    },
    put(id, data) {
      return exclusive(async () => {
        assertAssetId(id)
        let created = false
        try {
          // Storing a blob again (a re-import) rewrites the same bytes: that moves lastModified, so the blob is
          // renewed (it is in use, its collection wait starts over). The new content lands atomically on close().
          const existing = await find(id)
          const d = await dir()
          const handle = await d.getFileHandle(id, { create: true })
          created = existing === null
          // The browser keeps the old (empty) file until close() succeeds, so a failed write leaves no partial blob.
          const w = await handle.createWritable()
          try {
            await w.write(existing ?? data)
            await w.close()
          } catch (e) {
            await w.abort().catch(() => undefined)
            throw e
          }
        } catch (e) {
          // Remove the empty file this call created, but never one another tab has meanwhile completed.
          if (created && id !== EMPTY_ASSET_ID) {
            const d = await dir()
            const size = await d.getFileHandle(id).then((h) => h.getFile()).then((f) => f.size).catch(() => -1)
            if (size === 0) await d.removeEntry(id).catch(() => undefined)
          }
          throw toStorageError(e)
        }
        forgetMark(id)
      })
    },
    get: mustFind,
    remove(id) {
      return exclusive(async () => {
        if (!ASSET_ID.test(id)) return
        try {
          await (await dir()).removeEntry(id)
        } catch (e) {
          if (isNotFound(e)) return
          throw toStorageError(e)
        }
      })
    },
    async list() {
      try {
        const out: string[] = []
        const iter = (await dir()) as unknown as AsyncIterable<[string, FileSystemHandle]>
        for await (const [name, handle] of iter) {
          if (handle.kind !== 'file' || !ASSET_ID.test(name)) continue
          try {
            if (present(name, await (handle as FileSystemFileHandle).getFile())) out.push(name)
          } catch (e) {
            if (!isNotFound(e)) throw e // removed by another tab while listing
          }
        }
        return out
      } catch (e) {
        throw toStorageError(e)
      }
    },
    async storedAt(id) {
      return (await mustFind(id)).lastModified
    },
  }
}
