import { fakeOpfsRoot, type FakeOpfsOptions } from './testing/fakeOpfs'
import { sceneTextWith } from './testing/testScene'
import { createOpfsStorage } from './opfsStorage'

function setup(opts?: FakeOpfsOptions) {
  const fake = fakeOpfsRoot({ slow: true, lastModified: 42, ...opts })
  return { files: fake.files, storage: createOpfsStorage(fake.handle) }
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
  files.set('x.scene.json', 'tx')
  expect(await storage.list()).toEqual([{ id: 'x', title: 'x', modified: 42 }])
})

it('rebuilds the index when index.json is corrupt, and keeps it usable', async () => {
  const { storage, files } = setup()
  files.set('x.scene.json', 'tx')
  files.set('index.json', '{not json')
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

it('a first write that fails leaves no empty scene file behind, but an overwrite that fails keeps the old text', async () => {
  let err: Error | undefined = new Error('disk error')
  const { storage, files } = setup({ failWrite: () => err })
  await expect(storage.write({ id: 'a', title: 'A', modified: 1 }, 't')).rejects.toThrow('disk error')
  expect(files.has('a.scene.json')).toBe(false)
  expect(await storage.list()).toEqual([])
  err = undefined
  await storage.write({ id: 'a', title: 'A', modified: 1 }, 'old')
  err = new Error('disk error')
  await expect(storage.write({ id: 'a', title: 'A', modified: 2 }, 'new')).rejects.toThrow('disk error')
  expect(await storage.read('a')).toBe('old')
})

it('a zero-size scene file (a write interrupted before close) is skipped by the index rebuild and cannot be read', async () => {
  const { storage, files } = setup()
  files.set('x.scene.json', 'tx')
  files.set('half.scene.json', '')
  expect((await storage.list()).map((s) => s.id)).toEqual(['x'])
  await expect(storage.read('half')).rejects.toMatchObject({ code: 'not-found' })
  await storage.write({ id: 'half', title: 'H', modified: 3 }, 'whole')
  expect(await storage.read('half')).toBe('whole')
})

it('a failed first write removes its file only while it is still empty', async () => {
  const fake = fakeOpfsRoot({
    failWrite: () => {
      fake.files.set('a.scene.json', 'completed by another tab')
      return new Error('disk error')
    },
  })
  const storage = createOpfsStorage(fake.handle)
  await expect(storage.write({ id: 'a', title: 'A', modified: 1 }, 't')).rejects.toThrow('disk error')
  expect(fake.files.get('a.scene.json')).toBe('completed by another tab')
})

it('summaries that carry extra fields from an earlier version are read without error', async () => {
  const { storage, files } = setup()
  files.set('index.json', JSON.stringify([{ id: 'a', title: 'A', modified: 1, assetIds: ['x'] }, { id: 'b', title: 'B', modified: 2, assetIds: 5 }]))
  files.set('a.scene.json', 'ta')
  files.set('b.scene.json', 'tb')
  expect((await storage.list()).map((s) => s.id)).toEqual(['b', 'a'])
})

it('list() adds a scene file the index lacks, titled from the scene, and listIds() scans the directory', async () => {
  const { storage, files } = setup()
  await storage.write({ id: 'a', title: 'A', modified: 1 }, 'ta')
  files.set('b.scene.json', sceneTextWith('Found me', []))
  files.set('c.scene.json', 'not a scene')
  files.set('empty.scene.json', '')
  expect((await storage.listIds()).sort()).toEqual(['a', 'b', 'c'])
  const list = await storage.list()
  expect(list.map((s) => [s.id, s.title]).sort()).toEqual([['a', 'A'], ['b', 'Found me'], ['c', 'c']])
  expect(JSON.parse(files.get('index.json') as string)).toHaveLength(3) // healed on disk
})

it('listIds() ignores the index entirely', async () => {
  const { storage, files } = setup()
  files.set('index.json', JSON.stringify([{ id: 'ghost', title: 'G', modified: 1 }]))
  files.set('x.scene.json', 'tx')
  expect(await storage.listIds()).toEqual(['x'])
})

it('a first write needs as few directory round trips as it can: one handle lookup per file written, plus the index probe', async () => {
  // Each lookup is an IPC to the browser process; under load every one costs hundreds of ms, and boot waits for them in a row.
  const fake = fakeOpfsRoot()
  const dirHandle = await fake.root.getDirectoryHandle('scenes')
  const spy = vi.spyOn(dirHandle, 'getFileHandle')
  fake.root.getDirectoryHandle.mockImplementation(async () => dirHandle)
  await createOpfsStorage(fake.handle).write({ id: 'a', title: 'A', modified: 1 }, 'ta')
  expect(spy.mock.calls.map((c) => c[0])).toEqual(['a.scene.json', 'index.json', 'index.json'])
})

it('a write while index.json is missing or corrupt does not scan the scenes, and list() still shows every scene with its summary kept', async () => {
  const { storage, files } = setup()
  files.set('old.scene.json', sceneTextWith('Old', []))
  await storage.write({ id: 'new', title: 'New', modified: 1000 }, sceneTextWith('Ignored title', []))
  expect(JSON.parse(files.get('index.json') as string)).toEqual([{ id: 'new', title: 'New', modified: 1000 }])
  expect((await storage.list()).map((s) => [s.id, s.title])).toEqual([['new', 'New'], ['old', 'Old']])
  files.set('index.json', '{corrupt')
  await storage.write({ id: 'new2', title: 'New2', modified: 2000 }, sceneTextWith('New2', []))
  const ids = (await storage.list()).map((s) => s.id)
  expect(ids[0]).toBe('new2')
  expect([...ids].sort()).toEqual(['new', 'new2', 'old'])
})
