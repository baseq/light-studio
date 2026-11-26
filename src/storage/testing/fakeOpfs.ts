import { vi } from 'vitest'
/** Test double: an in-memory OPFS root with named sub-directories, enough of the File System Access API for the storage code. */
export type Stored = string | Blob

export type FakeOpfsOptions = {
  /** Return an error to make the next write fail with it. */
  failWrite?: (data: Stored) => Error | undefined
  /** Yield to the event loop around every operation, to expose interleaving. */
  slow?: boolean
  lastModified?: number
  /** When set, a file's lastModified is the clock's value at the moment its write is closed. */
  clock?: () => number
  /** Names whose getFile() fails with NotFoundError, as if another tab removed them mid-listing. */
  vanishing?: Set<string>
}

export function fakeOpfsRoot(opts: FakeOpfsOptions = {}) {
  const tick = () => (opts.slow ? new Promise<void>((r) => setTimeout(r, 0)) : Promise.resolve())
  const notFound = () => new DOMException('nope', 'NotFoundError')
  const times = new Map<string, number>()
  const dirs = new Map<string, Map<string, Stored>>()
  const fileMap = (name: string) => {
    let m = dirs.get(name)
    if (!m) dirs.set(name, (m = new Map()))
    return m
  }

  const fileHandle = (files: Map<string, Stored>, name: string, key: string) => ({
    kind: 'file' as const,
    name,
    async getFile() {
      await tick()
      if (opts.vanishing?.has(name)) throw notFound()
      return new File([files.get(name) ?? ''], name, { lastModified: times.get(`${key}/${name}`) ?? opts.lastModified ?? 1 })
    },
    async createWritable() {
      await tick()
      let buf: Stored = ''
      return {
        async write(t: Stored) {
          await tick()
          const err = opts.failWrite?.(t)
          if (err) throw err
          buf = t
        },
        async close() {
          await tick()
          files.set(name, buf)
          if (opts.clock) times.set(`${key}/${name}`, opts.clock())
        },
        async abort() {},
      }
    },
  })

  const dirHandle = (files: Map<string, Stored>, key: string) => ({
    kind: 'directory' as const,
    async getFileHandle(name: string, o?: { create?: boolean }) {
      await tick()
      if (!files.has(name)) {
        if (!o?.create) throw notFound()
        files.set(name, '')
      }
      return fileHandle(files, name, key)
    },
    async removeEntry(name: string) {
      await tick()
      if (!files.delete(name)) throw notFound()
    },
    async *[Symbol.asyncIterator]() {
      for (const name of [...files.keys()]) yield [name, fileHandle(files, name, key)] as const
    },
  })

  fileMap('scenes')
  fileMap('assets')
  // Files at the root (the move marker) are kept apart from the sub-directories' files.
  const rootFiles = new Map<string, Stored>()
  const rootFileDir = dirHandle(rootFiles, '<root>')
  const root = {
    getDirectoryHandle: vi.fn(async (name: string) => dirHandle(fileMap(name), name)),
    getFileHandle: vi.fn(rootFileDir.getFileHandle),
    removeEntry: vi.fn(rootFileDir.removeEntry),
  }
  return {
    root,
    /** The scenes directory's files. */
    files: fileMap('scenes'),
    /** The assets directory's files. */
    blobs: fileMap('assets'),
    /** Files at the root (not in a sub-directory). */
    rootFiles,
    handle: root as unknown as FileSystemDirectoryHandle,
  }
}
