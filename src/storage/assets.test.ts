import { IDBFactory } from 'fake-indexeddb'
import 'fake-indexeddb/auto'
import { fakeOpfsRoot } from './fakeOpfs'
import { createIdbAssets } from './idbAssets'
import { createMemoryAssets } from './memoryAssets'
import { createOpfsAssets } from './opfsAssets'
import type { AssetStorage } from './types'

const ID = 'a'.repeat(64)
const OTHER = 'b'.repeat(64)

beforeEach(() => {
  globalThis.indexedDB = new IDBFactory()
})
afterEach(() => vi.restoreAllMocks())

const bytes = async (b: Blob) => new Uint8Array(await b.arrayBuffer())

const backends: [string, () => AssetStorage][] = [
  ['opfs', () => createOpfsAssets(fakeOpfsRoot().handle)],
  ['idb', () => createIdbAssets()],
  ['memory', () => createMemoryAssets()],
]

it.each(backends)('%s: put, has, get, list, remove', async (_n, make) => {
  const a = make()
  const blob = new Blob([new Uint8Array([1, 2, 3])])
  expect(await a.has(ID)).toBe(false)
  await a.put(ID, blob)
  await a.put(ID, new Blob(['ignored']))
  expect(await a.has(ID)).toBe(true)
  expect(await bytes(await a.get(ID))).toEqual(new Uint8Array([1, 2, 3]))
  expect(await a.list()).toEqual([ID])
  await a.put(OTHER, new Blob(['x']))
  expect((await a.list()).sort()).toEqual([ID, OTHER])
  await a.remove(ID)
  await a.remove(ID)
  expect(await a.has(ID)).toBe(false)
  await expect(a.get(ID)).rejects.toMatchObject({ code: 'not-found' })
})

it('opfs: a full disk rejects with quota, leaves no blob behind and keeps working', async () => {
  let full = true
  const fake = fakeOpfsRoot({ failWrite: () => (full ? new DOMException('full', 'QuotaExceededError') : undefined) })
  const a = createOpfsAssets(fake.handle)
  await expect(a.put(ID, new Blob(['x']))).rejects.toMatchObject({ code: 'quota' })
  expect(await a.has(ID)).toBe(false)
  expect(await a.list()).toEqual([])
  full = false
  await a.put(ID, new Blob(['x']))
  expect(await a.has(ID)).toBe(true)
})

it('idb: a full disk rejects with quota', async () => {
  const a = createIdbAssets()
  vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(() => {
    throw new DOMException('full', 'QuotaExceededError')
  })
  await expect(a.put(ID, new Blob(['x']))).rejects.toMatchObject({ code: 'quota' })
})

it('opfs: ids that are not SHA-256 digests are never touched as paths', async () => {
  const fake = fakeOpfsRoot()
  const a = createOpfsAssets(fake.handle)
  await expect(a.put('../scenes/x', new Blob(['x']))).rejects.toMatchObject({ code: 'not-found' })
  expect(await a.has('../scenes/x')).toBe(false)
  await a.remove('../scenes/x')
  fake.blobs.set('stray.tmp', 'x')
  expect(await a.list()).toEqual([])
})

it('idb: asset blobs live in a database separate from the scenes', async () => {
  await createIdbAssets().put(ID, new Blob(['x']))
  const names = (await indexedDB.databases()).map((d) => d.name)
  expect(names).toEqual(['light-studio-assets'])
})
