/** Test double: an in-memory OPFS root with named sub-directories, enough of the File System Access API for the storage code. */
export type Stored = string | Blob

export type FakeOpfsOptions = {
  /** Return an error to make the next write fail with it. */
  failWrite?: (data: Stored) => Error | undefined
  /** Yield to the event loop around every operation, to expose interleaving. */
  slow?: boolean
  lastModified?: number
}

export function fakeOpfsRoot(opts: FakeOpfsOptions = {}) {
  const tick = () => (opts.slow ? new Promise<void>((r) => setTimeout(r, 0)) : Promise.resolve())
  const notFound = () => new DOMException('nope', 'NotFoundError')
  const dirs = new Map<string, Map<string, Stored>>()
  const fileMap = (name: string) => {
    let m = dirs.get(name)
    if (!m) dirs.set(name, (m = new Map()))
    return m
  }

  const fileHandle = (files: Map<string, Stored>, name: string) => ({
    kind: 'file' as const,
    name,
    async getFile() {
      await tick()
      const data = files.get(name) ?? ''
      const lastModified = opts.lastModified ?? 1
      return typeof data === 'string' ? { lastModified, text: async () => data } : new File([data], name, { lastModified })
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
        },
        async abort() {},
      }
    },
  })

  const dirHandle = (files: Map<string, Stored>) => ({
    kind: 'directory' as const,
    async getFileHandle(name: string, o?: { create?: boolean }) {
      await tick()
      if (!files.has(name)) {
        if (!o?.create) throw notFound()
        files.set(name, '')
      }
      return fileHandle(files, name)
    },
    async removeEntry(name: string) {
      await tick()
      if (!files.delete(name)) throw notFound()
    },
    async *[Symbol.asyncIterator]() {
      for (const name of [...files.keys()]) yield [name, fileHandle(files, name)] as const
    },
  })

  fileMap('scenes')
  fileMap('assets')
  const root = { getDirectoryHandle: vi.fn(async (name: string) => dirHandle(fileMap(name))) }
  return {
    root,
    /** The scenes directory's files. */
    files: fileMap('scenes'),
    /** The assets directory's files. */
    blobs: fileMap('assets'),
    handle: root as unknown as FileSystemDirectoryHandle,
  }
}
