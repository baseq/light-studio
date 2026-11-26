import { IDBFactory } from 'fake-indexeddb'
import 'fake-indexeddb/auto'
import { createIdbAssets } from './idbAssets'
import { createIdbStorage } from './idbStorage'
import { fakeOpfsRoot } from './testing/fakeOpfs'
import { sceneTextWith } from './testing/testScene'
import { BACKEND_KEY, MOVE_MARKER_FILE, openStorage, PENDING_MOVE_DELETIONS_KEY } from './index'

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

describe('after a completed move, a marker in OPFS stops IndexedDB being copied again', () => {
  it('move, delete in OPFS, clear localStorage alone, boot: the deleted scene stays deleted; IndexedDB keeps its copies', async () => {
    local.set(BACKEND_KEY, 'idb')
    const idb = createIdbStorage()
    await idb.write(summary('a', 1), 'ta')
    await idb.write(summary('b', 2), 'tb')
    const opfs = fakeOpfsRoot()
    stubOpfs(async () => opfs.root)
    const s = (await openStorage()).scenes
    expect((await s.list()).map((x) => x.id)).toEqual(['b', 'a'])
    await s.remove('a')
    // The user clears this site's localStorage alone (OPFS and IndexedDB stay).
    local.clear()
    const again = (await openStorage()).scenes
    expect((await again.list()).map((x) => x.id)).toEqual(['b'])
    expect(local.get(BACKEND_KEY)).toBe('opfs')
    // The IndexedDB data is never deleted.
    expect(await idb.read('a')).toBe('ta')
  })

  it('move, clear localStorage, OPFS fails so the session runs on IndexedDB: the scene made and edited there reaches OPFS with its edits and its blob; pre-move deletions stay deleted; a deleted post-move scene stays deleted', async () => {
    const T0 = Date.UTC(2026, 10, 26, 12)
    const now = vi.spyOn(Date, 'now').mockReturnValue(T0)
    const blob = 'b'.repeat(64)
    const idb = createIdbStorage()
    await idb.write(summary('a', T0 - 5000), 'ta')
    await idb.write(summary('b', T0 - 4000), 'tb')
    const opfs = fakeOpfsRoot()
    stubOpfs(async () => opfs.root)
    // Boot 1: the move completes (marker at T0); the user deletes a in OPFS.
    const moved = await openStorage()
    await moved.scenes.remove('a')
    // localStorage alone is cleared; boot 2: OPFS fails to open, so the app runs on IndexedDB (remembered 'idb', deletions recorded).
    local.clear()
    stubOpfs(() => Promise.reject(new Error('transient')))
    const fallback = await openStorage()
    expect(local.get(BACKEND_KEY)).toBe('idb')
    now.mockReturnValue(T0 + 60_000)
    await fallback.assets.put(blob, new Blob(['model']))
    await fallback.scenes.write(summary('n', T0 + 60_000), sceneTextWith('N', [blob]))
    const edited = sceneTextWith('N edited', [blob])
    await fallback.scenes.write(summary('n', T0 + 90_000), edited)
    await fallback.scenes.write(summary('gone', T0 + 70_000), 'tgone')
    await fallback.scenes.remove('gone')
    // Boot 3: OPFS opens again.
    stubOpfs(async () => opfs.root)
    const later = await openStorage()
    expect((await later.scenes.list()).map((x) => x.id).sort()).toEqual(['b', 'n'])
    expect(await later.scenes.read('n')).toBe(edited)
    expect((await later.scenes.list()).find((x) => x.id === 'n')!.modified).toBe(T0 + 90_000)
    expect(await later.assets.has(blob)).toBe(true)
    expect(local.get(BACKEND_KEY)).toBe('opfs')
    expect(local.has(PENDING_MOVE_DELETIONS_KEY)).toBe(false)
  })

  it('with the marker and nothing remembered, a newer IndexedDB scene does not replace the OPFS scene of the same id (the clock alone decides nothing), and a tombstoned one is not copied', async () => {
    const T0 = Date.UTC(2026, 10, 26, 12)
    vi.spyOn(Date, 'now').mockReturnValue(T0)
    await createIdbStorage().write(summary('a', T0 - 5000), 'ta')
    const opfs = fakeOpfsRoot()
    stubOpfs(async () => opfs.root)
    const moved = await openStorage()
    await moved.scenes.write(summary('a', T0 + 1000), 'ta in opfs')
    const idb = createIdbStorage()
    await idb.write(summary('a', T0 + 2000), 'ta newer in idb')
    await idb.write(summary('t', T0 + 3000), 'tt')
    local.clear()
    local.set(PENDING_MOVE_DELETIONS_KEY, JSON.stringify(['t']))
    const later = await openStorage()
    expect(await later.scenes.read('a')).toBe('ta in opfs')
    expect((await later.scenes.list()).map((x) => x.id)).toEqual(['a'])
  })

  it('the marker is written once the move completes, with its date; never when the copy fails', async () => {
    local.set(BACKEND_KEY, 'idb')
    await createIdbStorage().write(summary('a', 1), 'ta')
    const opfs = fakeOpfsRoot()
    stubOpfs(async () => opfs.root)
    vi.spyOn(Date, 'now').mockReturnValue(Date.UTC(2026, 10, 26, 12))
    await openStorage()
    expect(String(opfs.rootFiles.get(MOVE_MARKER_FILE))).toContain('2026-11-26T12:00:00.000Z')

    // A copy that fails part-way: no marker, so the next open resumes it.
    local.set(BACKEND_KEY, 'idb')
    const failing = fakeOpfsRoot({ failWrite: () => new DOMException('full', 'QuotaExceededError') })
    stubOpfs(async () => failing.root)
    const opened = await openStorage()
    expect(opened.movePending).toBe(true)
    expect(failing.rootFiles.has(MOVE_MARKER_FILE)).toBe(false)
  })

  it('a marker that cannot be written leaves the move complete (OPFS remembered); without it a later localStorage-only clear copies everything again, as before', async () => {
    await createIdbStorage().write(summary('a', 1), 'ta')
    const opfs = fakeOpfsRoot()
    opfs.root.getFileHandle.mockRejectedValue(new DOMException('no', 'NoModificationAllowedError'))
    stubOpfs(async () => opfs.root)
    const s = (await openStorage()).scenes
    expect(await s.read('a')).toBe('ta')
    expect(local.get(BACKEND_KEY)).toBe('opfs')
    // Without a marker, a later localStorage-only clear copies everything again, as before the marker existed: a deleted scene returns.
    await s.remove('a')
    local.clear()
    const again = (await openStorage()).scenes
    expect(await again.read('a')).toBe('ta')
  })

  it('with the marker and IndexedDB remembered (a session that fell back to it), a newer IndexedDB copy of a scene replaces the OPFS one, an older does not', async () => {
    const T0 = Date.UTC(2026, 10, 26, 12)
    vi.spyOn(Date, 'now').mockReturnValue(T0)
    await createIdbStorage().write(summary('a', T0 - 5000), 'ta')
    await createIdbStorage().write(summary('b', T0 - 4000), 'tb')
    const opfs = fakeOpfsRoot()
    stubOpfs(async () => opfs.root)
    const moved = await openStorage()
    await moved.scenes.write(summary('a', T0 + 1000), 'ta in opfs')
    await moved.scenes.write(summary('b', T0 + 9000), 'tb in opfs')
    const idb = createIdbStorage()
    await idb.write(summary('a', T0 + 2000), 'ta edited on idb')
    await idb.write(summary('b', T0 + 3000), 'tb edited on idb, older than opfs')
    local.clear()
    local.set(BACKEND_KEY, 'idb')
    const later = await openStorage()
    expect(await later.scenes.read('a')).toBe('ta edited on idb')
    expect(await later.scenes.read('b')).toBe('tb in opfs')
  })

  it('a catch-up copy moves the marker\'s date on: a scene it copied, then deleted in OPFS, stays deleted after another localStorage-only clear', async () => {
    const T0 = Date.UTC(2026, 10, 26, 12)
    const now = vi.spyOn(Date, 'now').mockReturnValue(T0)
    await createIdbStorage().write(summary('a', T0 - 5000), 'ta')
    const opfs = fakeOpfsRoot()
    stubOpfs(async () => opfs.root)
    await openStorage()
    await createIdbStorage().write(summary('n', T0 + 1000), 'tn') // made on IndexedDB after the move
    local.clear()
    now.mockReturnValue(T0 + 2000)
    const caughtUp = await openStorage()
    expect(await caughtUp.scenes.read('n')).toBe('tn')
    expect(String(opfs.rootFiles.get(MOVE_MARKER_FILE))).toContain(new Date(T0 + 2000).toISOString())
    await caughtUp.scenes.remove('n')
    local.clear()
    const later = await openStorage()
    expect((await later.scenes.list()).map((x) => x.id)).toEqual(['a'])
  })

  it('a scene modified at the very time in the marker is copied, not hidden', async () => {
    const T0 = Date.UTC(2026, 10, 26, 12)
    vi.spyOn(Date, 'now').mockReturnValue(T0)
    await createIdbStorage().write(summary('a', T0 - 5000), 'ta')
    const opfs = fakeOpfsRoot()
    stubOpfs(async () => opfs.root)
    await openStorage()
    await createIdbStorage().write(summary('tie', T0), 'ttie')
    local.clear()
    const later = await openStorage()
    expect(await later.scenes.read('tie')).toBe('ttie')
  })

  it('a marker with no readable date (an empty file: the write failed after it was created) uses the file\'s time', async () => {
    const T0 = Date.UTC(2026, 10, 26, 12)
    const opfs = fakeOpfsRoot({ lastModified: T0 })
    opfs.rootFiles.set(MOVE_MARKER_FILE, '')
    const idb = createIdbStorage()
    await idb.write(summary('old', T0 - 1), 'told')
    await idb.write(summary('new', T0 + 1), 'tnew')
    stubOpfs(async () => opfs.root)
    const s = (await openStorage()).scenes
    expect((await s.list()).map((x) => x.id)).toEqual(['new'])
  })

  it('a catch-up copy puts the blobs a scene uses before the scene: a scene write that fails leaves its blob in OPFS and no scene', async () => {
    const T0 = Date.UTC(2026, 10, 26, 12)
    vi.spyOn(Date, 'now').mockReturnValue(T0)
    const blob = 'c'.repeat(64)
    const text = sceneTextWith('N', [blob])
    await createIdbAssets().put(blob, new Blob(['model']))
    await createIdbStorage().write(summary('n', T0 + 1000), text)
    const opfs = fakeOpfsRoot({ failWrite: (d) => (d === text ? new DOMException('full', 'QuotaExceededError') : undefined) })
    opfs.rootFiles.set(MOVE_MARKER_FILE, `moved on ${new Date(T0).toISOString()}`)
    stubOpfs(async () => opfs.root)
    const opened = await openStorage()
    expect(opened.movePending).toBe(true)
    expect(opfs.blobs.has(blob)).toBe(true)
    expect(opfs.files.has('n.scene.json')).toBe(false)
  })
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

describe('IndexedDB failing to open while OPFS works', () => {
  const idbBroken = () =>
    vi.spyOn(IDBFactory.prototype, 'open').mockImplementation(() => {
      throw new Error('idb broken')
    })

  it('with no backend remembered, runs on OPFS without a pending move and records nothing, so the copy is tried again next time', async () => {
    await createIdbStorage().write(summary('old'), 'told') // listed by databases(), so the copy has to open IndexedDB
    const opfs = fakeOpfsRoot()
    stubOpfs(async () => opfs.root)
    idbBroken()
    const opened = await openStorage()
    expect(opened.movePending).toBeFalsy()
    await opened.scenes.write(summary('new'), 'tn')
    expect(opfs.files.get('new.scene.json')).toBe('tn')
    expect(local.get(BACKEND_KEY)).toBeUndefined()

    vi.restoreAllMocks() // IndexedDB works again: the next open copies its scene and records OPFS
    const later = await openStorage()
    expect((await later.scenes.list()).map((x) => x.id).sort()).toEqual(['new', 'old'])
    expect(local.get(BACKEND_KEY)).toBe('opfs')
  })

  it('with IndexedDB remembered, fails the open (Retry), writing nothing to OPFS and keeping IndexedDB remembered: running on OPFS could edit a stale copy', async () => {
    local.set(BACKEND_KEY, 'idb')
    await createIdbStorage().write(summary('old'), 'told')
    const opfs = fakeOpfsRoot()
    stubOpfs(async () => opfs.root)
    idbBroken()
    await expect(openStorage()).rejects.toMatchObject({ name: 'StorageError', code: 'failed' })
    expect(opfs.files.size).toBe(0)
    expect(opfs.blobs.size).toBe(0)
    expect(local.get(BACKEND_KEY)).toBe('idb')
  })
})

it('with no backend remembered, the copy never overwrites an OPFS scene, even with a newer IndexedDB one (a clock set back could make a frozen copy look newer)', async () => {
  // Without a remembered backend (localStorage not writable, say) the copy runs at every start, so IndexedDB is not known to hold the newer work.
  const idb = createIdbStorage()
  await idb.write(summary('a', 50), 'idb text, stamped later')
  const opfs = fakeOpfsRoot()
  stubOpfs(async () => opfs.root)
  const { createOpfsStorage } = await import('./opfsStorage')
  await createOpfsStorage(opfs.root as unknown as FileSystemDirectoryHandle).write(summary('a', 10), 'opfs work')
  const s = (await openStorage()).scenes
  expect(await s.read('a')).toBe('opfs work')
  expect((await s.list()).find((x) => x.id === 'a')).toEqual(summary('a', 10))
})

describe('a scene deleted while the move is pending', () => {
  /** IndexedDB holds 'a' and 'b'; the copy writes 'a' to OPFS, then fails on 'b' until `fix()`. */
  async function pendingMove() {
    local.set(BACKEND_KEY, 'idb')
    const idb = createIdbStorage()
    await idb.write(summary('a', 2), 'ta')
    await idb.write(summary('b', 1), 'tb')
    let failB = true
    const opfs = fakeOpfsRoot({ failWrite: (data) => (failB && data === 'tb' ? new Error('disk error') : undefined) })
    stubOpfs(async () => opfs.root)
    const first = await openStorage()
    expect(first.movePending).toBe(true)
    expect(opfs.files.get('a.scene.json')).toBe('ta')
    return { first, opfs, fix: () => void (failB = false) }
  }

  it('does not come back when the move completes: its id is remembered, the copy skips it and removes its OPFS copy, and the list is cleared', async () => {
    const { first, opfs, fix } = await pendingMove()
    await first.scenes.remove('a')
    expect(await createIdbStorage().listIds()).toEqual(['b'])
    expect(JSON.parse(local.get(PENDING_MOVE_DELETIONS_KEY)!)).toEqual(['a'])
    fix()
    const later = await openStorage()
    expect(later.movePending).toBeFalsy()
    expect((await later.scenes.list()).map((x) => x.id)).toEqual(['b'])
    expect(opfs.files.has('a.scene.json')).toBe(false)
    expect(local.get(BACKEND_KEY)).toBe('opfs')
    expect(local.has(PENDING_MOVE_DELETIONS_KEY)).toBe(false)
  })

  it('a deletion that fails records nothing, so the scene is not dropped from the move', async () => {
    const { first, opfs, fix } = await pendingMove()
    vi.spyOn(IDBObjectStore.prototype, 'delete').mockImplementation(() => {
      throw new DOMException('nope', 'UnknownError')
    })
    await expect(first.scenes.remove('a')).rejects.toThrow()
    expect(local.has(PENDING_MOVE_DELETIONS_KEY)).toBe(false)
    vi.restoreAllMocks()
    fix()
    const later = await openStorage()
    expect((await later.scenes.list()).map((x) => x.id).sort()).toEqual(['a', 'b'])
    expect(opfs.files.get('a.scene.json')).toBe('ta')
  })

  it('without localStorage the deletion still succeeds (the scene may then come back after the move)', async () => {
    const { first } = await pendingMove()
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new DOMException('denied', 'SecurityError')
      },
      setItem: () => {
        throw new DOMException('denied', 'SecurityError')
      },
      removeItem: () => {
        throw new DOMException('denied', 'SecurityError')
      },
    })
    await first.scenes.remove('a')
    expect(await createIdbStorage().listIds()).toEqual(['b'])
  })

  it('also when OPFS would not open: a scene a failed move already copied, deleted then, stays deleted after the move (boots 1, 2, 3)', async () => {
    // Boot 1: the copy writes 'a' to OPFS, then fails on 'b'.
    local.set(BACKEND_KEY, 'idb')
    const idb = createIdbStorage()
    await idb.write(summary('a', 2), 'ta')
    await idb.write(summary('b', 1), 'tb')
    let failB = true
    let opfsOpens = true
    const opfs = fakeOpfsRoot({ failWrite: (data) => (failB && data === 'tb' ? new Error('disk error') : undefined) })
    stubOpfs(async () => (opfsOpens ? opfs.root : Promise.reject(new DOMException('transient', 'UnknownError'))))
    expect((await openStorage()).movePending).toBe(true)
    expect(opfs.files.get('a.scene.json')).toBe('ta')
    // Boot 2: OPFS will not open, so the app runs on IndexedDB; the user deletes 'a'.
    opfsOpens = false
    const second = await openStorage()
    await second.scenes.remove('a')
    expect(await createIdbStorage().listIds()).toEqual(['b'])
    // Boot 3: OPFS opens and the copy completes without 'a'.
    opfsOpens = true
    failB = false
    const third = await openStorage()
    expect(local.get(BACKEND_KEY)).toBe('opfs')
    expect((await third.scenes.list()).map((x) => x.id)).toEqual(['b'])
    expect(opfs.files.has('a.scene.json')).toBe(false)
    expect(local.has(PENDING_MOVE_DELETIONS_KEY)).toBe(false)
  })

  it('is not recorded when OPFS is unsupported, so no move can follow', async () => {
    const opfs = fakeOpfsRoot()
    stubOpfs(async () => opfs.root, false) // no createWritable: IndexedDB is the backend, with nothing to move to
    await createIdbStorage().write(summary('a'), 'ta')
    const s = await openStorage()
    expect(s.movePending).toBeFalsy()
    await s.scenes.remove('a')
    expect(local.has(PENDING_MOVE_DELETIONS_KEY)).toBe(false)
  })
})

it('a copy that cannot read one IndexedDB blob opens IndexedDB instead, with every scene, and says the move is pending', async () => {
  local.set(BACKEND_KEY, 'idb')
  const A = 'a'.repeat(64)
  const B = 'b'.repeat(64)
  await createIdbAssets().put(A, new Blob(['a']))
  await createIdbAssets().put(B, new Blob(['b']))
  await createIdbStorage().write(summary('x', 1), 'tx')
  await createIdbStorage().write(summary('y', 2), 'ty')
  const realGet = IDBObjectStore.prototype.get
  vi.spyOn(IDBObjectStore.prototype, 'get').mockImplementation(function (this: IDBObjectStore, key: IDBValidKey | IDBKeyRange) {
    if (key === B) throw new DOMException('The file could not be read', 'NotReadableError')
    return realGet.call(this, key)
  })
  const opfs = fakeOpfsRoot()
  stubOpfs(async () => opfs.root)
  const opened = await openStorage()
  expect(opened.movePending).toBe(true)
  expect((await opened.scenes.list()).map((s) => s.id)).toEqual(['y', 'x'])
  expect(await opened.scenes.read('x')).toBe('tx')
  await opened.scenes.write(summary('z', 3), 'tz') // the user works on IndexedDB
  expect(await createIdbStorage().read('z')).toBe('tz')
  expect(opfs.files.has('z.scene.json')).toBe(false)
  expect(local.get(BACKEND_KEY)).toBe('idb')
})

it('a scene edited in IndexedDB after a failed copy reaches OPFS when the copy completes: a newer IndexedDB scene replaces the stale copy', async () => {
  local.set(BACKEND_KEY, 'idb')
  const idb = createIdbStorage()
  await idb.write(summary('a', 1), 'ta')
  await idb.write(summary('b', 1), 'tb')
  let failB = true
  const opfs = fakeOpfsRoot({ failWrite: (data) => (failB && data === 'tb' ? new Error('disk error') : undefined) })
  stubOpfs(async () => opfs.root)
  const first = await openStorage()
  expect(first.movePending).toBe(true)
  expect(opfs.files.get('a.scene.json')).toBe('ta') // copied before the failure
  await first.scenes.write(summary('a', 5), 'ta edited') // the user edits 'a' on IndexedDB
  failB = false
  const later = await openStorage()
  expect(later.movePending).toBeFalsy()
  expect(await later.scenes.read('a')).toBe('ta edited')
  expect((await later.scenes.list()).find((s) => s.id === 'a')).toEqual(summary('a', 5))
  expect(await later.scenes.read('b')).toBe('tb')
  expect(local.get(BACKEND_KEY)).toBe('opfs')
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
    // An incomplete copy opens IndexedDB, where every scene is, and records nothing new.
    const first = await openStorage()
    expect(first.movePending).toBe(true)
    expect(await first.scenes.read('a')).toBe('ta')
    expect(local.get(BACKEND_KEY)).toBe('idb')
    expect(opfs.blobs.has(A)).toBe(true) // what was copied stays, and is not copied again
    expect(opfs.files.has('a.scene.json')).toBe(false)

    failScenes = false
    const second = await openStorage()
    expect(second.movePending).toBeFalsy()
    expect(local.get(BACKEND_KEY)).toBe('opfs')
    expect(await second.scenes.read('a')).toBe('ta')
  })

  it('a full disk part-way through the blobs opens IndexedDB with every scene, and a later open with space completes the copy', async () => {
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
    const first = await openStorage()
    expect(first.movePending).toBe(true)
    expect((await first.scenes.list()).map((x) => x.id).sort()).toEqual(['a', 'b'])
    expect(await (await first.assets.get(B)).text()).toBe('idb b')
    expect(opfs.blobs.size).toBe(1)
    expect(opfs.files.size).toBe(0) // no scene was copied ahead of its blobs
    expect(local.get(BACKEND_KEY)).toBe('idb')

    full = false
    const later = await openStorage()
    expect(later.movePending).toBeFalsy()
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
