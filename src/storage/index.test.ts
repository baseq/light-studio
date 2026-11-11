import { IDBFactory } from 'fake-indexeddb'
import 'fake-indexeddb/auto'
import { createIdbStorage } from './idbStorage'
import { BACKEND_KEY, openStorage } from './index'

/** An in-memory OPFS root: enough of the File System Access API for createOpfsStorage. */
function fakeOpfsRoot(files = new Map<string, string>()) {
  const notFound = () => new DOMException('nope', 'NotFoundError')
  const fileHandle = (name: string) => ({
    kind: 'file' as const,
    async getFile() {
      const data = files.get(name) ?? ''
      return { lastModified: 1, text: async () => data }
    },
    async createWritable() {
      let buf = ''
      return {
        async write(t: string) {
          buf = t
        },
        async close() {
          files.set(name, buf)
        },
        async abort() {},
      }
    },
  })
  const scenes = {
    kind: 'directory' as const,
    async getFileHandle(name: string, o?: { create?: boolean }) {
      if (!files.has(name)) {
        if (!o?.create) throw notFound()
        files.set(name, '')
      }
      return fileHandle(name)
    },
    async removeEntry(name: string) {
      if (!files.delete(name)) throw notFound()
    },
    async *[Symbol.asyncIterator]() {
      for (const name of [...files.keys()]) yield [name, fileHandle(name)] as const
    },
  }
  const root = { getDirectoryHandle: vi.fn(async () => scenes) }
  return { root, files }
}

function stubOpfs(getDirectory: () => Promise<unknown>, writable = true) {
  vi.stubGlobal('navigator', { storage: { getDirectory, persist: vi.fn(async () => true) } })
  class FakeFileHandle {}
  if (writable) (FakeFileHandle.prototype as Record<string, unknown>).createWritable = () => {}
  vi.stubGlobal('FileSystemFileHandle', FakeFileHandle)
}

let local: Map<string, string>
beforeEach(() => {
  globalThis.indexedDB = new IDBFactory()
  local = new Map()
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => local.get(k) ?? null,
    setItem: (k: string, v: string) => void local.set(k, v),
    removeItem: (k: string) => void local.delete(k),
  })
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const summary = (id: string, modified = 1) => ({ id, title: id.toUpperCase(), modified })

it('chooses OPFS when available and remembers it', async () => {
  const opfs = fakeOpfsRoot()
  stubOpfs(async () => opfs.root)
  const s = await openStorage()
  await s.write(summary('a'), 't')
  expect(opfs.files.get('a.scene.json')).toBe('t')
  expect(local.get(BACKEND_KEY)).toBe('opfs')
})

it('chooses IndexedDB when createWritable is absent, and remembers it', async () => {
  const opfs = fakeOpfsRoot()
  stubOpfs(async () => opfs.root, false)
  const s = await openStorage()
  await s.write(summary('a'), 't')
  expect(opfs.root.getDirectoryHandle).not.toHaveBeenCalled()
  expect(await createIdbStorage().read('a')).toBe('t')
  expect(local.get(BACKEND_KEY)).toBe('idb')
})

it('falls back to IndexedDB when OPFS fails the first time it is tried', async () => {
  stubOpfs(() => Promise.reject(new DOMException('blocked', 'SecurityError')))
  const s = await openStorage()
  await s.write(summary('a'), 't')
  expect(await createIdbStorage().read('a')).toBe('t')
  expect(local.get(BACKEND_KEY)).toBe('idb')
})

it('falls back to IndexedDB when a first-time OPFS probe fails after getDirectory', async () => {
  const opfs = fakeOpfsRoot()
  opfs.root.getDirectoryHandle.mockRejectedValue(new Error('broken'))
  stubOpfs(async () => opfs.root)
  await openStorage()
  expect(local.get(BACKEND_KEY)).toBe('idb')
})

it('does not fall back when OPFS was used before and now fails to open', async () => {
  local.set(BACKEND_KEY, 'opfs')
  await createIdbStorage().write(summary('old'), 'x') // a fallback would show this instead of the OPFS scenes
  stubOpfs(() => Promise.reject(new Error('transient')))
  await expect(openStorage()).rejects.toMatchObject({ name: 'StorageError', code: 'failed' })
  expect(local.get(BACKEND_KEY)).toBe('opfs')
})

it('does not fall back when OPFS was used before and its probe fails', async () => {
  local.set(BACKEND_KEY, 'opfs')
  const opfs = fakeOpfsRoot()
  opfs.root.getDirectoryHandle.mockRejectedValue(new Error('broken'))
  stubOpfs(async () => opfs.root)
  await expect(openStorage()).rejects.toMatchObject({ code: 'failed' })
})

it('copies IndexedDB scenes into OPFS once, keeping the IndexedDB copies', async () => {
  local.set(BACKEND_KEY, 'idb')
  const idb = createIdbStorage()
  await idb.write(summary('a', 1), 'ta')
  await idb.write(summary('b', 2), 'tb')
  const opfs = fakeOpfsRoot()
  stubOpfs(async () => opfs.root)
  const s = await openStorage()
  expect(await s.list()).toEqual([summary('b', 2), summary('a', 1)])
  expect(await s.read('a')).toBe('ta')
  expect(await s.read('b')).toBe('tb')
  expect(await idb.read('a')).toBe('ta')
  expect(local.get(BACKEND_KEY)).toBe('opfs')

  // Once OPFS is the remembered backend, IndexedDB is not copied again: a scene deleted in OPFS stays deleted.
  await s.remove('a')
  await idb.write(summary('c', 3), 'tc')
  const again = await openStorage()
  expect((await again.list()).map((x) => x.id)).toEqual(['b'])
})

it('migration never overwrites an OPFS scene with the same id', async () => {
  const idb = createIdbStorage()
  await idb.write(summary('a', 1), 'old idb text')
  await idb.write(summary('b', 1), 'tb')
  const opfs = fakeOpfsRoot()
  stubOpfs(async () => opfs.root)
  const { createOpfsStorage } = await import('./opfsStorage')
  await createOpfsStorage(opfs.root as unknown as FileSystemDirectoryHandle).write(summary('a', 5), 'opfs text')
  const s = await openStorage()
  expect(await s.read('a')).toBe('opfs text')
  expect(await s.read('b')).toBe('tb')
  expect((await s.list()).find((x) => x.id === 'a')).toEqual(summary('a', 5))
})

it('a failed migration still opens OPFS but does not record it, so the copy is retried', async () => {
  const opfs = fakeOpfsRoot()
  stubOpfs(async () => opfs.root)
  vi.spyOn(IDBFactory.prototype, 'open').mockImplementation(() => {
    throw new Error('idb broken')
  })
  const s = await openStorage()
  await s.write(summary('a'), 't')
  expect(opfs.files.get('a.scene.json')).toBe('t')
  expect(local.get(BACKEND_KEY)).toBeUndefined()
})

it('rejects with unavailable when neither exists', async () => {
  vi.stubGlobal('navigator', {})
  vi.stubGlobal('indexedDB', undefined)
  await expect(openStorage()).rejects.toMatchObject({ code: 'unavailable' })
})

it.each(['SecurityError', 'NotAllowedError', 'InvalidStateError'])('maps an IndexedDB open that throws %s (site data blocked) to unavailable', async (name) => {
  vi.stubGlobal('navigator', {})
  vi.spyOn(IDBFactory.prototype, 'open').mockImplementation(() => {
    throw new DOMException('blocked', name)
  })
  await expect(openStorage()).rejects.toMatchObject({ code: 'unavailable' })
})

it('maps both backends being denied to unavailable', async () => {
  stubOpfs(() => Promise.reject(new DOMException('blocked', 'SecurityError')))
  vi.spyOn(IDBFactory.prototype, 'open').mockImplementation(() => {
    throw new DOMException('blocked', 'SecurityError')
  })
  await expect(openStorage()).rejects.toMatchObject({ code: 'unavailable' })
})

it('maps any other IndexedDB open failure to failed', async () => {
  vi.stubGlobal('navigator', {})
  vi.spyOn(IDBFactory.prototype, 'open').mockImplementation(() => {
    throw new Error('disk on fire')
  })
  await expect(openStorage()).rejects.toMatchObject({ code: 'failed' })
})

it('survives persist() throwing, navigator.storage missing and localStorage throwing', async () => {
  vi.stubGlobal('navigator', {
    storage: {
      persist: () => {
        throw new Error('x')
      },
    },
  })
  await expect(openStorage()).resolves.toBeDefined()
  vi.stubGlobal('navigator', {})
  vi.stubGlobal('localStorage', {
    getItem: () => {
      throw new DOMException('denied', 'SecurityError')
    },
    setItem: () => {
      throw new DOMException('denied', 'SecurityError')
    },
  })
  await expect(openStorage()).resolves.toBeDefined()
})
