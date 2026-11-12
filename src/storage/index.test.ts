import { IDBFactory } from 'fake-indexeddb'
import 'fake-indexeddb/auto'
import { createIdbAssets } from './idbAssets'
import { createIdbStorage } from './idbStorage'
import { fakeOpfsRoot } from './testing/fakeOpfs'
import { BACKEND_KEY, openStorage, StorageError } from './index'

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
  const s = (await openStorage()).scenes
  await s.write(summary('a'), 't')
  expect(opfs.files.get('a.scene.json')).toBe('t')
  expect(local.get(BACKEND_KEY)).toBe('opfs')
})

it('chooses IndexedDB when createWritable is absent, and remembers it', async () => {
  const opfs = fakeOpfsRoot()
  stubOpfs(async () => opfs.root, false)
  const s = (await openStorage()).scenes
  await s.write(summary('a'), 't')
  expect(opfs.root.getDirectoryHandle).not.toHaveBeenCalled()
  expect(await createIdbStorage().read('a')).toBe('t')
  expect(local.get(BACKEND_KEY)).toBe('idb')
})

it('falls back to IndexedDB when OPFS fails the first time it is tried', async () => {
  stubOpfs(() => Promise.reject(new DOMException('blocked', 'SecurityError')))
  const s = (await openStorage()).scenes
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
  const s = (await openStorage()).scenes
  expect(await s.list()).toEqual([summary('b', 2), summary('a', 1)])
  expect(await s.read('a')).toBe('ta')
  expect(await s.read('b')).toBe('tb')
  expect(await idb.read('a')).toBe('ta')
  expect(local.get(BACKEND_KEY)).toBe('opfs')

  // Once OPFS is the remembered backend, IndexedDB is not copied again: a scene deleted in OPFS stays deleted.
  await s.remove('a')
  await idb.write(summary('c', 3), 'tc')
  const again = (await openStorage()).scenes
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
  const s = (await openStorage()).scenes
  expect(await s.read('a')).toBe('opfs text')
  expect(await s.read('b')).toBe('tb')
  expect((await s.list()).find((x) => x.id === 'a')).toEqual(summary('a', 5))
})

it('a copy that cannot read IndexedDB fails the open with the copy reason, records nothing, and writes no scene to OPFS', async () => {
  await createIdbStorage().write(summary('old'), 'told') // something to copy, so the copy has to open IndexedDB
  const opfs = fakeOpfsRoot()
  stubOpfs(async () => opfs.root)
  vi.spyOn(IDBFactory.prototype, 'open').mockImplementation(() => {
    throw new Error('idb broken')
  })
  await expect(openStorage()).rejects.toMatchObject({ name: 'StorageError', code: 'failed', reason: 'copy-incomplete' })
  expect(opfs.files.size).toBe(0)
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

it('a first boot with nothing in IndexedDB opens the OPFS folders once each, not again to look for scenes to copy', async () => {
  const opfs = fakeOpfsRoot()
  stubOpfs(async () => opfs.root)
  await openStorage()
  expect(opfs.root.getDirectoryHandle).toHaveBeenCalledTimes(2) // scenes and assets, from the open probe
  expect(local.get(BACKEND_KEY)).toBe('opfs')
})

it('a first boot on a fresh browser does not create the IndexedDB databases just to find them empty', async () => {
  const opfs = fakeOpfsRoot()
  stubOpfs(async () => opfs.root)
  await openStorage()
  expect(await indexedDB.databases()).toEqual([])
  expect(local.get(BACKEND_KEY)).toBe('opfs')
})

it('an IndexedDB that cannot list its databases is still checked by opening it', async () => {
  local.set(BACKEND_KEY, 'idb')
  await createIdbStorage().write(summary('a'), 'ta')
  vi.spyOn(IDBFactory.prototype, 'databases').mockRejectedValue(new Error('unsupported'))
  const opfs = fakeOpfsRoot()
  stubOpfs(async () => opfs.root)
  expect(await (await openStorage()).scenes.read('a')).toBe('ta')
})

describe('asset blobs', () => {
  const A = 'a'.repeat(64)
  const B = 'b'.repeat(64)
  const blob = (s: string) => new Blob([s])
  const text = async (b: Blob) => b.text()

  it('opens asset storage on OPFS and on IndexedDB', async () => {
    const opfs = fakeOpfsRoot()
    stubOpfs(async () => opfs.root)
    const a = await openStorage()
    await a.assets.put(A, blob('x'))
    expect(opfs.blobs.has(A)).toBe(true)

    local.clear()
    vi.unstubAllGlobals()
    vi.stubGlobal('localStorage', { getItem: (k: string) => local.get(k) ?? null, setItem: (k: string, v: string) => void local.set(k, v) })
    vi.stubGlobal('navigator', {})
    const b = await openStorage()
    await b.assets.put(B, blob('y'))
    expect(await createIdbAssets().has(B)).toBe(true)
    expect(local.get(BACKEND_KEY)).toBe('idb')
  })

  it('copies asset blobs when migrating IndexedDB to OPFS, keeping the IndexedDB copies and never overwriting', async () => {
    local.set(BACKEND_KEY, 'idb')
    const idbAssets = createIdbAssets()
    await idbAssets.put(A, blob('idb a'))
    await idbAssets.put(B, blob('idb b'))
    const opfs = fakeOpfsRoot()
    opfs.blobs.set(B, 'already in opfs')
    stubOpfs(async () => opfs.root)
    const s = await openStorage()
    expect(await text(await s.assets.get(A))).toBe('idb a')
    expect(opfs.blobs.get(B)).toBe('already in opfs')
    expect((await s.assets.list()).sort()).toEqual([A, B])
    expect(await idbAssets.has(A)).toBe(true)
    expect(await idbAssets.has(B)).toBe(true)
    expect(local.get(BACKEND_KEY)).toBe('opfs')
  })

  it('a migration that fails part-way is not recorded and is retried, copying what is missing', async () => {
    local.set(BACKEND_KEY, 'idb')
    await createIdbAssets().put(A, blob('idb a'))
    await createIdbStorage().write(summary('a'), 'ta')
    let failScenes = true
    // The blob copies; writing the scene text (a string) then fails.
    const opfs = fakeOpfsRoot({ failWrite: (data) => (failScenes && typeof data === 'string' && data === 'ta' ? new Error('disk error') : undefined) })
    stubOpfs(async () => opfs.root)
    // An incomplete copy is a failed open, not an empty OPFS: the scenes stay where they are and nothing is recorded.
    await expect(openStorage()).rejects.toMatchObject({ code: 'failed', reason: 'copy-incomplete' })
    expect(local.get(BACKEND_KEY)).toBe('idb')
    expect(opfs.blobs.has(A)).toBe(true) // what was copied stays, and is not copied again
    expect(opfs.files.has('a.scene.json')).toBe(false)

    failScenes = false
    const second = await openStorage()
    expect(local.get(BACKEND_KEY)).toBe('opfs')
    expect(await second.scenes.read('a')).toBe('ta')
  })

  it('a full disk part-way through the blobs fails the open with the copy reason, and a later open with space completes the copy', async () => {
    local.set(BACKEND_KEY, 'idb')
    await createIdbAssets().put(A, blob('idb a'))
    await createIdbAssets().put(B, blob('idb b'))
    await createIdbStorage().write(summary('a'), 'ta')
    await createIdbStorage().write(summary('b'), 'tb')
    let full = true
    let puts = 0
    // The first blob fits; the second does not.
    const opfs = fakeOpfsRoot({ failWrite: (data) => (typeof data !== 'string' && full && ++puts > 1 ? new DOMException('full', 'QuotaExceededError') : undefined) })
    stubOpfs(async () => opfs.root)
    const error = await openStorage().then(() => null, (e: unknown) => e)
    expect(error).toBeInstanceOf(StorageError)
    expect(error).toMatchObject({ code: 'failed', reason: 'copy-incomplete' })
    expect(opfs.blobs.size).toBe(1)
    expect(opfs.files.size).toBe(0) // no scene was copied ahead of its blobs
    expect(local.get(BACKEND_KEY)).toBe('idb')

    full = false
    const later = await openStorage()
    expect((await later.scenes.list()).map((x) => x.id).sort()).toEqual(['a', 'b'])
    expect((await later.assets.list()).sort()).toEqual([A, B])
    expect(local.get(BACKEND_KEY)).toBe('opfs')
    expect(await createIdbStorage().read('a')).toBe('ta') // the IndexedDB copies are kept
  })

  it('the copy retry repairs an empty blob left in OPFS by an interrupted put', async () => {
    local.set(BACKEND_KEY, 'idb')
    await createIdbAssets().put(A, blob('good copy'))
    const opfs = fakeOpfsRoot()
    opfs.blobs.set(A, '') // interrupted put: zero bytes
    stubOpfs(async () => opfs.root)
    const s = await openStorage()
    expect(await text(await s.assets.get(A))).toBe('good copy')
    expect(local.get(BACKEND_KEY)).toBe('opfs')
  })
})
