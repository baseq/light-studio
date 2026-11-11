import { parseScene } from '../core/schema/parse'
import { byNewest, StorageError, toStorageError, type SceneStorage, type SceneSummary } from './types'

const SUFFIX = '.scene.json'
const INDEX = 'index.json'

function isNotFound(e: unknown): boolean {
  return typeof e === 'object' && e !== null && (e as { name?: unknown }).name === 'NotFoundError'
}

function isSummary(v: unknown): v is SceneSummary {
  if (typeof v !== 'object' || v === null) return false
  const s = v as Record<string, unknown>
  return typeof s.id === 'string' && typeof s.title === 'string' && typeof s.modified === 'number'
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
    // One lookup, creating the file if needed: every extra call is a round trip to the browser process.
    const handle = await d.getFileHandle(name, { create: true })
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
      // A file this call created and could not fill would otherwise be listed as an empty scene. Only a still-empty
      // file is removed: an overwrite keeps its old text (writes land on close()) and another tab's completed file stays.
      const size = await d.getFileHandle(name).then((h) => h.getFile()).then((f) => f.size).catch(() => -1)
      if (size === 0) await d.removeEntry(name).catch(() => undefined)
      throw e
    }
  }

  /** Every non-empty scene file in the directory, whatever the index says. */
  async function scan(d: FileSystemDirectoryHandle): Promise<{ id: string; modified: number }[]> {
    const out: { id: string; modified: number }[] = []
    const iter = d as unknown as AsyncIterable<[string, FileSystemHandle]>
    for await (const [name, handle] of iter) {
      if (handle.kind !== 'file' || !name.endsWith(SUFFIX)) continue
      const id = name.slice(0, -SUFFIX.length)
      let modified = 0
      try {
        const file = await (handle as FileSystemFileHandle).getFile()
        if (file.size === 0) continue // a write interrupted before close: not a scene
        modified = file.lastModified
      } catch (e) {
        if (isNotFound(e)) continue // removed while scanning
        // unknown modified time
      }
      out.push({ id, modified })
    }
    return out
  }

  async function rebuildIndex(d: FileSystemDirectoryHandle): Promise<SceneSummary[]> {
    return (await scan(d)).map(({ id, modified }) => ({ id, title: id, modified }))
  }

  /** A scene file the index lacks (a lost index update) is listed again, titled from the scene when it parses. */
  async function healIndex(d: FileSystemDirectoryHandle, list: SceneSummary[]): Promise<SceneSummary[]> {
    const known = new Set(list.map((s) => s.id))
    const missing = (await scan(d)).filter((f) => !known.has(f.id))
    if (missing.length === 0) return list
    const healed = [...list]
    for (const { id, modified } of missing) {
      let title = id
      try {
        const parsed = parseScene(await (await (await d.getFileHandle(id + SUFFIX)).getFile()).text())
        if (parsed.ok) title = parsed.doc.metadata.title
      } catch {
        // keep the id as the title
      }
      healed.push({ id, title, modified })
    }
    await saveIndex(d, healed).catch(() => undefined) // best effort: the listing is right either way
    return healed
  }

  /** The saved index, or null when it is missing or unusable. */
  async function readIndex(d: FileSystemDirectoryHandle): Promise<SceneSummary[] | null> {
    try {
      const file = await (await d.getFileHandle(INDEX)).getFile()
      const parsed: unknown = JSON.parse(await file.text())
      if (Array.isArray(parsed) && parsed.every(isSummary)) return parsed
    } catch {
      // missing or unparsable
    }
    return null
  }

  async function loadIndex(d: FileSystemDirectoryHandle): Promise<SceneSummary[]> {
    return (await readIndex(d)) ?? rebuildIndex(d)
  }

  const saveIndex = (d: FileSystemDirectoryHandle, list: SceneSummary[]) =>
    writeFile(d, INDEX, JSON.stringify(list))

  return {
    async list() {
      try {
        // Wait for pending writes so the listing reflects them.
        return (
          await exclusive(async () => {
            const d = await dir()
            const saved = await readIndex(d)
            return saved ? healIndex(d, saved) : rebuildIndex(d)
          })
        ).sort(byNewest)
      } catch (e) {
        throw toStorageError(e)
      }
    },
    async listIds() {
      try {
        return (await exclusive(async () => scan(await dir()))).map((f) => f.id)
      } catch (e) {
        throw toStorageError(e)
      }
    },
    async read(id) {
      try {
        const d = await dir()
        const file = await (await d.getFileHandle(id + SUFFIX)).getFile()
        if (file.size === 0) throw new StorageError('not-found', `Scene ${id} not found`)
        return await file.text()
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
          // A missing or unusable index is not rebuilt by scanning every scene (boot waits for this write): it starts
          // from this summary, and list() adds the scene files it lacks.
          const saved = (await readIndex(d)) ?? []
          await saveIndex(d, [...saved.filter((s) => s.id !== summary.id), summary])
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
