import { byNewest, StorageError, toStorageError, type SceneStorage, type SceneSummary } from './types'

const SUFFIX = '.scene.json'
const INDEX = 'index.json'

function isNotFound(e: unknown): boolean {
  return typeof e === 'object' && e !== null && (e as { name?: unknown }).name === 'NotFoundError'
}

function isSummary(v: unknown): v is SceneSummary {
  if (typeof v !== 'object' || v === null) return false
  const s = v as Record<string, unknown>
  const ids = s.assetIds
  return (
    typeof s.id === 'string' &&
    typeof s.title === 'string' &&
    typeof s.modified === 'number' &&
    (ids === undefined || (Array.isArray(ids) && ids.every((i) => typeof i === 'string')))
  )
}

export function createOpfsStorage(root: FileSystemDirectoryHandle): SceneStorage {
  let queue: Promise<unknown> = Promise.resolve()
  // Serialises every mutation so index read-modify-write cycles never interleave.
  const exclusive = <T>(task: () => Promise<T>): Promise<T> => {
    const run = queue.then(task, task)
    queue = run.catch(() => undefined)
    return run
  }

  const dir = () => root.getDirectoryHandle('scenes', { create: true })

  async function writeFile(d: FileSystemDirectoryHandle, name: string, text: string) {
    let existed = true
    const handle = await d.getFileHandle(name).catch(async (e: unknown) => {
      if (!isNotFound(e)) throw e
      existed = false
      return d.getFileHandle(name, { create: true })
    })
    try {
      const w = await handle.createWritable()
      try {
        await w.write(text)
        await w.close()
      } catch (e) {
        await w.abort().catch(() => undefined)
        throw e
      }
    } catch (e) {
      // A file this call created and could not fill would otherwise be listed as an empty scene.
      if (!existed) await d.removeEntry(name).catch(() => undefined)
      throw e
    }
  }

  async function rebuildIndex(d: FileSystemDirectoryHandle): Promise<SceneSummary[]> {
    const out: SceneSummary[] = []
    const iter = d as unknown as AsyncIterable<[string, FileSystemHandle]>
    for await (const [name, handle] of iter) {
      if (handle.kind !== 'file' || !name.endsWith(SUFFIX)) continue
      const id = name.slice(0, -SUFFIX.length)
      let modified = 0
      try {
        modified = (await (handle as FileSystemFileHandle).getFile()).lastModified
      } catch {
        // unknown modified time
      }
      out.push({ id, title: id, modified })
    }
    return out
  }

  async function loadIndex(d: FileSystemDirectoryHandle): Promise<SceneSummary[]> {
    try {
      const file = await (await d.getFileHandle(INDEX)).getFile()
      const parsed: unknown = JSON.parse(await file.text())
      if (Array.isArray(parsed) && parsed.every(isSummary)) return parsed
    } catch {
      // missing or unparsable: rebuild below
    }
    return rebuildIndex(d)
  }

  const saveIndex = (d: FileSystemDirectoryHandle, list: SceneSummary[]) =>
    writeFile(d, INDEX, JSON.stringify(list))

  return {
    async list() {
      try {
        // Wait for pending writes so the listing reflects them.
        return (await exclusive(async () => loadIndex(await dir()))).sort(byNewest)
      } catch (e) {
        throw toStorageError(e)
      }
    },
    async read(id) {
      try {
        const d = await dir()
        return await (await d.getFileHandle(id + SUFFIX)).getFile().then((f) => f.text())
      } catch (e) {
        if (isNotFound(e)) throw new StorageError('not-found', `Scene ${id} not found`)
        throw toStorageError(e)
      }
    },
    write(summary, text) {
      return exclusive(async () => {
        try {
          const d = await dir()
          await writeFile(d, summary.id + SUFFIX, text)
          const list = (await loadIndex(d)).filter((s) => s.id !== summary.id)
          list.push(summary)
          await saveIndex(d, list)
        } catch (e) {
          throw toStorageError(e)
        }
      })
    },
    remove(id) {
      return exclusive(async () => {
        try {
          const d = await dir()
          try {
            await d.removeEntry(id + SUFFIX)
          } catch (e) {
            if (!isNotFound(e)) throw e
          }
          const list = await loadIndex(d)
          const next = list.filter((s) => s.id !== id)
          if (next.length !== list.length) await saveIndex(d, next)
        } catch (e) {
          throw toStorageError(e)
        }
      })
    },
  }
}
