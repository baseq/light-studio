import { removeUnreferencedAssets, ASSET_GC_MARKS_KEY, ASSET_GC_WAIT_MS } from './assetGc'
import { createIdbAssets } from './idbAssets'
import { createOpfsAssets } from './opfsAssets'
import { createOpfsStorage } from './opfsStorage'
import { fakeOpfsRoot } from './testing/fakeOpfs'
import { IDBFactory } from 'fake-indexeddb'
import 'fake-indexeddb/auto'
import { createMemoryAssets } from './memoryAssets'
import { sceneTextWith } from './testing/testScene'
import { StorageError, type AppStorage, type AssetStorage, type SceneStorage } from './types'

const A = 'a'.repeat(64)
const B = 'b'.repeat(64)
const C = 'c'.repeat(64)
const H = 60 * 60 * 1000
const T0 = 1_000_000_000_000

let local: Map<string, string>
let clock = T0
beforeEach(() => {
  local = new Map()
  clock = T0
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => local.get(k) ?? null,
    setItem: (k: string, v: string) => void local.set(k, v),
    removeItem: (k: string) => void local.delete(k),
  })
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

/** `scenes`: scene id -> stored text (undefined: unreadable). Summaries deliberately carry no references. */
function setup(scenes: Record<string, string | undefined>, blobs: string[] = []) {
  const assets = createMemoryAssets(() => clock)
  const hooks = { failList: false }
  const hidden = new Set<string>()
  const store: Record<string, string | undefined> = { ...scenes }
  const sceneStorage: SceneStorage = {
    list: async () => {
      if (hooks.failList) throw new Error('list failed')
      return Object.keys(store).filter((id) => !hidden.has(id)).map((id) => ({ id, title: id, modified: 1 }))
    },
    listIds: async () => {
      if (hooks.failList) throw new Error('list failed')
      return Object.keys(store)
    },
    read: async (id) => {
      const t = store[id]
      if (t === undefined) throw new StorageError('not-found', id)
      return t
    },
    write: async () => {},
    remove: async () => {},
  }
  const storage: AppStorage = { scenes: sceneStorage, assets }
  const ready = Promise.all(blobs.map((id) => assets.put(id, new Blob([id]))))
  const run = async () => {
    await ready
    return removeUnreferencedAssets(storage, clock)
  }
  return { storage, assets, store, hooks, hidden, run, ready }
}

const marks = () => JSON.parse(local.get(ASSET_GC_MARKS_KEY) ?? '{}') as Record<string, number>

it('removes only blobs no scene refers to, and only after the wait', async () => {
  const t = setup({ s1: sceneTextWith('s1', [A]), s2: sceneTextWith('s2', [A, B]) }, [A, B, C])
  expect(await t.run()).toEqual([])
  expect(marks()).toEqual({ [C]: T0 })
  clock += ASSET_GC_WAIT_MS
  expect(await t.run()).toEqual([C])
  expect((await t.assets.list()).sort()).toEqual([A, B])
  expect(marks()).toEqual({})
})

it('an imported but not yet saved blob survives another session collecting', async () => {
  const t = setup({ s1: sceneTextWith('s1', []) }, [])
  await t.assets.put(A, new Blob(['imported'])) // tab A: blob put, autosave still pending
  expect(await t.run()).toEqual([])
  expect(await t.assets.has(A)).toBe(true)
  clock += 5 * 60 * 1000 // tab A's autosave lands
  t.store.s1 = sceneTextWith('s1', [A])
  clock += 48 * H
  expect(await t.run()).toEqual([])
  expect(await t.assets.has(A)).toBe(true)
})

it('a blob whose only node was deleted and saved survives while the asset table entry is saved', async () => {
  const text = JSON.parse(sceneTextWith('s1', [A]))
  text.nodes = {}
  text.nodeOrder = []
  const t = setup({ s1: JSON.stringify(text) }, [A])
  expect(Object.keys(text.assets)).toEqual([A])
  expect(await t.run()).toEqual([])
  clock += 48 * H
  expect(await t.run()).toEqual([])
  expect(await t.assets.has(A)).toBe(true)
  expect(marks()).toEqual({})
})

it('once the entry is pruned: marked first, kept at 23 h, removed at 25 h only if also stored 24 h ago', async () => {
  const t = setup({ s1: sceneTextWith('s1', []) }, [A])
  await t.ready
  expect(await t.run()).toEqual([])
  expect(marks()).toEqual({ [A]: T0 })
  clock += 23 * H
  expect(await t.run()).toEqual([])
  expect(await t.assets.has(A)).toBe(true)
  clock += 2 * H
  expect(await t.run()).toEqual([A])
  expect(await t.assets.has(A)).toBe(false)
})

it('a blob stored less than the wait ago is kept even when its mark is old', async () => {
  const t = setup({ s1: sceneTextWith('s1', []) }, [])
  local.set(ASSET_GC_MARKS_KEY, JSON.stringify({ [A]: T0 - 48 * H }))
  clock = T0
  await t.assets.put(A, new Blob(['fresh']))
  expect(await t.run()).toEqual([])
  expect(await t.assets.has(A)).toBe(true)
})

it('a blob that becomes referenced between runs loses its mark and needs a fresh full wait', async () => {
  const t = setup({ s1: sceneTextWith('s1', []) }, [A])
  await t.run()
  clock += 20 * H
  t.store.s1 = sceneTextWith('s1', [A])
  await t.run()
  expect(marks()).toEqual({})
  clock += 10 * H
  t.store.s1 = sceneTextWith('s1', [])
  expect(await t.run()).toEqual([]) // would be 30 h after the first mark
  clock += 20 * H
  expect(await t.run()).toEqual([])
  clock += 5 * H
  expect(await t.run()).toEqual([A])
})

it('marks for blobs that are no longer stored are dropped', async () => {
  const t = setup({ s1: sceneTextWith('s1', []) }, [A])
  local.set(ASSET_GC_MARKS_KEY, JSON.stringify({ [B]: T0 }))
  await t.run()
  expect(Object.keys(marks())).toEqual([A])
})

it('reads every scene: a summary says nothing, so a stale or missing index entry does not matter', async () => {
  const t = setup({ s1: sceneTextWith('s1', [A]), s2: sceneTextWith('s2', [B]) }, [A, B, C])
  t.hidden.add('s2') // the index lacks s2; its file exists
  await t.run()
  clock += 25 * H
  expect(await t.run()).toEqual([C])
  expect(await t.assets.has(B)).toBe(true)
})

it('removes nothing, and warns naming the scene, when a scene cannot be read or parsed', async () => {
  for (const text of [undefined, '{ broken']) {
    local.clear()
    const t = setup({ s1: sceneTextWith('s1', [A]), bad: text }, [A, C])
    await t.run()
    clock += 48 * H
    expect(await t.run()).toEqual([])
    expect((await t.assets.list()).sort()).toEqual([A, C])
    expect(console.warn).toHaveBeenCalledWith(expect.stringContaining('bad'))
  }
})

it('removes nothing when listing scenes fails', async () => {
  const t = setup({ s1: sceneTextWith('s1', []) }, [A])
  await t.run()
  clock += 48 * H
  t.hooks.failList = true
  await expect(t.run()).rejects.toThrow('list failed')
  expect(await t.assets.list()).toEqual([A])
})

describe('marks storage', () => {
  it('unreadable or unwritable localStorage removes nothing', async () => {
    const t = setup({ s1: sceneTextWith('s1', []) }, [A])
    await t.run()
    clock += 48 * H
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new DOMException('denied', 'SecurityError')
      },
      setItem: () => {},
    })
    expect(await t.run()).toEqual([])
    vi.stubGlobal('localStorage', { getItem: (k: string) => local.get(k) ?? null, setItem: () => { throw new DOMException('full', 'QuotaExceededError') } })
    expect(await t.run()).toEqual([])
    expect(await t.assets.has(A)).toBe(true)
  })

  it('an unparsable value is replaced with fresh marks and removes nothing this run', async () => {
    const t = setup({ s1: sceneTextWith('s1', []) }, [A])
    for (const bad of ['{nope', '[1]', '{"x":"y"}']) {
      local.set(ASSET_GC_MARKS_KEY, bad)
      clock += 48 * H
      expect(await t.run()).toEqual([])
      expect(marks()).toEqual({ [A]: clock })
    }
    expect(await t.assets.has(A)).toBe(true)
  })
})

it('works over any AssetStorage', () => {
  const a: AssetStorage = createMemoryAssets()
  expect(typeof a.storedAt).toBe('function')
})

it('a scene file missing from OPFS index.json still protects its blobs over two collections 25 h apart', async () => {
  const fake = fakeOpfsRoot()
  const scenes = createOpfsStorage(fake.handle)
  await scenes.write({ id: 's1', title: 's1', modified: 1 }, sceneTextWith('s1', []))
  fake.files.set('s2.scene.json', sceneTextWith('s2', [B])) // written by another tab; its index update was lost
  expect((await scenes.list()).map((s) => s.id)).toEqual(['s1', 's2']) // list() heals...
  fake.files.set('index.json', JSON.stringify([{ id: 's1', title: 's1', modified: 1 }])) // ...so break the index again
  const assets = createMemoryAssets(() => clock)
  await assets.put(B, new Blob(['b']))
  await assets.put(C, new Blob(['c']))
  const storage = { scenes, assets }
  await removeUnreferencedAssets(storage, clock)
  clock += 25 * H
  expect(await removeUnreferencedAssets(storage, clock)).toEqual([C])
  expect(await assets.has(B)).toBe(true)
})

describe.each([
  ['opfs', () => createOpfsAssets(fakeOpfsRoot({ clock: () => clock }).handle)],
  ['idb', () => createIdbAssets(() => clock)],
  ['memory', () => createMemoryAssets(() => clock)],
] as [string, () => AssetStorage][])('%s: re-importing a stored orphan', (_n, make) => {
  beforeEach(() => {
    globalThis.indexedDB = new IDBFactory()
  })

  it('refreshes its stored time and mark, so another session cannot remove it and a fresh full wait is needed', async () => {
    const assets = make()
    const t = setup({ s1: sceneTextWith('s1', []) })
    const storage = { scenes: t.storage.scenes, assets }
    await assets.put(A, new Blob(['a']))
    await removeUnreferencedAssets(storage, clock) // marked at T0
    clock += 25 * H
    await assets.put(A, new Blob(['a'])) // tab A imports the same file again; its scene is not saved yet
    expect(await assets.storedAt(A)).toBe(clock)
    expect(marks()[A]).toBeUndefined()
    expect(await removeUnreferencedAssets(storage, clock)).toEqual([]) // tab B collects
    expect(await assets.has(A)).toBe(true)
    clock += 23 * H
    expect(await removeUnreferencedAssets(storage, clock)).toEqual([])
    clock += 2 * H
    expect(await removeUnreferencedAssets(storage, clock)).toEqual([A])
  })
})

it('re-reads the stored time right before removing: a put landing after the decision wins', async () => {
  const t = setup({ s1: sceneTextWith('s1', []) }, [A])
  await t.run()
  clock += 25 * H
  const calls: number[] = []
  const real = t.assets.storedAt
  const assets: AssetStorage = {
    ...t.assets,
    storedAt: async (id) => {
      calls.push(1)
      return calls.length === 1 ? real(id) : clock // the second read sees a fresh put
    },
  }
  expect(await removeUnreferencedAssets({ scenes: t.storage.scenes, assets }, clock)).toEqual([])
  expect(calls.length).toBe(2)
  expect(await t.assets.has(A)).toBe(true)
})

it('a version 1 scene parses and does not block collection', async () => {
  const old = JSON.parse(sceneTextWith('v1', [A]))
  old.version = 1
  delete old.assets
  delete old.environment
  old.nodes = {}
  old.nodeOrder = []
  const t = setup({ v1: JSON.stringify(old) }, [A])
  await t.run()
  clock += 25 * H
  expect(await t.run()).toEqual([A])
  expect(console.warn).not.toHaveBeenCalled()
})
