import { IDBFactory } from 'fake-indexeddb'
import 'fake-indexeddb/auto'
import { fakeOpfsRoot } from './testing/fakeOpfs'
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
  ['opfs', () => createOpfsAssets(fakeOpfsRoot({ lastModified: Date.now() }).handle)],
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
  await expect(a.put('../scenes/x', new Blob(['x']))).rejects.toThrow(/not a valid asset id/i)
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

const EMPTY_ID = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'

describe('opfs: interrupted and concurrent writes', () => {
  it('a zero-size file (a put interrupted before close) counts as absent everywhere and a later put writes it', async () => {
    const fake = fakeOpfsRoot()
    const a = createOpfsAssets(fake.handle)
    fake.blobs.set(ID, '')
    expect(await a.has(ID)).toBe(false)
    expect(await a.list()).toEqual([])
    await expect(a.get(ID)).rejects.toMatchObject({ code: 'not-found' })
    await a.put(ID, new Blob([new Uint8Array([9])]))
    expect(await a.has(ID)).toBe(true)
    expect(await bytes(await a.get(ID))).toEqual(new Uint8Array([9]))
  })

  it('the empty input is a real asset: its zero-size file is present', async () => {
    const a = createOpfsAssets(fakeOpfsRoot().handle)
    await a.put(EMPTY_ID, new Blob([]))
    expect(await a.has(EMPTY_ID)).toBe(true)
    expect((await a.get(EMPTY_ID)).size).toBe(0)
    expect(await a.list()).toEqual([EMPTY_ID])
  })

  it('a failed put removes its file only while it is still empty: another tab finishing the same blob is kept', async () => {
    const fake = fakeOpfsRoot({
      failWrite: () => {
        fake.blobs.set(ID, 'completed by another tab')
        return new Error('disk error')
      },
    })
    const a = createOpfsAssets(fake.handle)
    await expect(a.put(ID, new Blob(['x']))).rejects.toThrow('disk error')
    expect(fake.blobs.get(ID)).toBe('completed by another tab')
  })
})

it.each(backends)('%s: put rejects an id that is not a SHA-256 digest with a clear error, and stores nothing', async (_n, make) => {
  const a = make()
  await expect(a.put('not-an-id', new Blob(['x']))).rejects.toThrow(/not a valid asset id/i)
  await expect(a.put('not-an-id', new Blob(['x']))).rejects.not.toMatchObject({ code: 'not-found' })
  expect(await a.list()).toEqual([])
})

it.each(backends)('%s: storedAt is when the blob was stored, and not-found when absent', async (_n, make) => {
  const a = make()
  await expect(a.storedAt(ID)).rejects.toMatchObject({ code: 'not-found' })
  const before = Date.now()
  await a.put(ID, new Blob(['x']))
  expect(await a.storedAt(ID)).toBeGreaterThanOrEqual(before - 1000)
})

it('idb: a bare Blob from an older value format reads back and counts as stored at 0', async () => {
  const { createStore, set } = await import('idb-keyval')
  await set(ID, new Blob(['legacy']), createStore('light-studio-assets', 'assets'))
  const a = createIdbAssets()
  expect(await (await a.get(ID)).text()).toBe('legacy')
  expect(await a.storedAt(ID)).toBe(0)
})

it('idb: get, remove and list failures are mapped like put', async () => {
  const a = createIdbAssets()
  vi.spyOn(IDBObjectStore.prototype, 'get').mockImplementation(() => {
    throw new DOMException('full', 'QuotaExceededError')
  })
  await expect(a.get(ID)).rejects.toMatchObject({ code: 'quota' })
  vi.spyOn(IDBObjectStore.prototype, 'delete').mockImplementation(() => {
    throw new DOMException('full', 'QuotaExceededError')
  })
  await expect(a.remove(ID)).rejects.toMatchObject({ code: 'quota' })
  vi.spyOn(IDBObjectStore.prototype, 'getAllKeys').mockImplementation(() => {
    throw new DOMException('full', 'QuotaExceededError')
  })
  await expect(a.list()).rejects.toMatchObject({ code: 'quota' })
})

it('opfs: a blob another tab removes mid-listing is skipped, not a failure', async () => {
  const fake = fakeOpfsRoot({ vanishing: new Set([OTHER]) })
  const a = createOpfsAssets(fake.handle)
  await a.put(ID, new Blob(['x']))
  fake.blobs.set(OTHER, 'y')
  expect(await a.list()).toEqual([ID])
})
