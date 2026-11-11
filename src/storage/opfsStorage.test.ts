import { createOpfsStorage } from './opfsStorage'

function notFound() {
  return new DOMException('nope', 'NotFoundError')
}
const tick = () => new Promise<void>((r) => setTimeout(r, 0))

class FakeFile {
  data: string
  constructor(data = '') {
    this.data = data
  }
}

function fakeDir(files: Map<string, FakeFile>, opts: { failWrite?: () => Error | undefined } = {}) {
  const fileHandle = (name: string, f: FakeFile) => ({
    kind: 'file' as const,
    name,
    async getFile() {
      await tick()
      return { lastModified: 42, text: async () => f.data }
    },
    async createWritable() {
      await tick()
      let buf = ''
      return {
        async write(t: string) {
          await tick()
          const err = opts.failWrite?.()
          if (err) throw err
          buf = t
        },
        async close() {
          await tick()
          f.data = buf
        },
        async abort() {},
      }
    },
  })
  const scenes = {
    kind: 'directory' as const,
    async getFileHandle(name: string, o?: { create?: boolean }) {
      await tick()
      let f = files.get(name)
      if (!f) {
        if (!o?.create) throw notFound()
        f = new FakeFile()
        files.set(name, f)
      }
      return fileHandle(name, f)
    },
    async removeEntry(name: string) {
      await tick()
      if (!files.delete(name)) throw notFound()
    },
    async *[Symbol.asyncIterator]() {
      for (const [name, f] of [...files]) yield [name, fileHandle(name, f)] as const
    },
  }
  const root = {
    async getDirectoryHandle() {
      return scenes
    },
  }
  return root as unknown as FileSystemDirectoryHandle
}

function setup(opts?: Parameters<typeof fakeDir>[1]) {
  const files = new Map<string, FakeFile>()
  return { files, storage: createOpfsStorage(fakeDir(files, opts)) }
}

it('round-trips and lists newest first', async () => {
  const { storage } = setup()
  await storage.write({ id: 'a', title: 'A', modified: 1 }, 'ta')
  await storage.write({ id: 'b', title: 'B', modified: 2 }, 'tb')
  expect((await storage.list()).map((s) => s.id)).toEqual(['b', 'a'])
  expect(await storage.read('a')).toBe('ta')
  await expect(storage.read('zzz')).rejects.toMatchObject({ code: 'not-found' })
})

it('rebuilds the index when index.json is missing', async () => {
  const { storage, files } = setup()
  files.set('x.scene.json', new FakeFile('tx'))
  expect(await storage.list()).toEqual([{ id: 'x', title: 'x', modified: 42 }])
})

it('rebuilds the index when index.json is corrupt, and keeps it usable', async () => {
  const { storage, files } = setup()
  files.set('x.scene.json', new FakeFile('tx'))
  files.set('index.json', new FakeFile('{not json'))
  expect((await storage.list()).map((s) => s.id)).toEqual(['x'])
  await storage.write({ id: 'y', title: 'Y', modified: 100 }, 'ty')
  expect((await storage.list()).map((s) => s.id)).toEqual(['y', 'x'])
})

it('serialises concurrent writes so the index keeps every scene', async () => {
  const { storage } = setup()
  const ids = ['a', 'b', 'c', 'd', 'e']
  await Promise.all(
    ids.map((id, i) => storage.write({ id, title: id.toUpperCase(), modified: i }, 'text-' + id)),
  )
  expect((await storage.list()).map((s) => s.id)).toEqual([...ids].reverse())
  for (const id of ids) expect(await storage.read(id)).toBe('text-' + id)
})

it('maps QuotaExceededError to StorageError quota and keeps working', async () => {
  let fail = true
  const { storage } = setup({
    failWrite: () => (fail ? new DOMException('full', 'QuotaExceededError') : undefined),
  })
  await expect(storage.write({ id: 'a', title: 'A', modified: 1 }, 't')).rejects.toMatchObject({
    code: 'quota',
  })
  fail = false
  await storage.write({ id: 'a', title: 'A', modified: 1 }, 't')
  expect(await storage.read('a')).toBe('t')
})

it('removes scenes and tolerates removing an absent one', async () => {
  const { storage } = setup()
  await storage.write({ id: 'a', title: 'A', modified: 1 }, 't')
  await storage.remove('a')
  await storage.remove('a')
  expect(await storage.list()).toEqual([])
  await expect(storage.read('a')).rejects.toMatchObject({ code: 'not-found' })
})
