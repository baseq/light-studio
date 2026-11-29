// @vitest-environment jsdom
import { IDBFactory } from 'fake-indexeddb'
import 'fake-indexeddb/auto'
import { createEmptyScene } from '../core/schema/factory'
import { parseScene } from '../core/schema/parse'
import type { SceneDocument } from '../core/schema/types'
import { BACKEND_KEY, createIdbAssets, createIdbStorage, createMemoryAssets, createOpfsAssets, createOpfsStorage, openStorage, StorageError, type AppStorage, type SceneStorage, type SceneSummary } from '../storage'
import { fakeOpfsRoot } from '../storage/testing/fakeOpfs'
import { sceneTextWith, sceneWith } from '../storage/testing/testScene'
import { removeNode, referencedAssetIds } from '../core/scene/edit'
import { createAutosave } from '../storage/autosave'
import { LAST_SCENE_KEY } from './boot'
import {
  BOOT_FAILED_BANNER,
  createSceneSession,
  MOVE_PENDING_BANNER,
  NOT_SAVING_BANNER,
  NO_STORAGE_BANNER,
  READ_ONLY_BANNER,
  UNSAVED_BANNER,
  type SessionDeps,
} from './sceneSession'

const T0 = 1_000_000_000_000
const DAY = 24 * 60 * 60 * 1000

function setup(opts: { lockHeld?: boolean; autosaveOnClock?: boolean } = {}) {
  const files = new Map<string, { summary: SceneSummary; text: string }>()
  const writes: { id: string; title: string }[] = []
  const entered: SceneDocument[] = []
  const hooks: { failWrites: boolean; failRemove: boolean; failLock: boolean; heldElsewhere: Set<string>; gate?: Promise<void>; clock: number; listCalls: number } = {
    clock: T0,
    listCalls: 0,
    failWrites: false,
    failRemove: false,
    failLock: false,
    heldElsewhere: new Set<string>(),
  }
  const storage: SceneStorage = {
    list: async () => [...files.values()].map((v) => v.summary).sort((a, b) => b.modified - a.modified),
    listIds: async () => (hooks.listCalls++, [...files.keys()]),
    read: async (id) => {
      const f = files.get(id)
      if (!f) throw new StorageError('not-found', id)
      return f.text
    },
    write: async (summary, text) => {
      if (hooks.gate) await hooks.gate
      if (hooks.failWrites) throw new StorageError('quota', 'full')
      files.set(summary.id, { summary, text })
      writes.push({ id: summary.id, title: summary.title })
    },
    remove: async (id) => {
      if (hooks.failRemove) throw new Error('remove failed')
      files.delete(id)
    },
  }
  const assets = createMemoryAssets(() => hooks.clock)
  const app: AppStorage = { scenes: storage, assets }
  let doc: SceneDocument = createEmptyScene('placeholder', 0)
  let readOnly = true
  const docListeners = new Set<() => void>()
  const locks = new Set<string>()
  const released: string[] = []
  const deps: SessionDeps = {
    openStorage: async () => app,
    acquireLock: async (id) => {
      if (hooks.failLock) throw new Error('lock failed')
      if (opts.lockHeld === false || hooks.heldElsewhere.has(id)) return { held: false, release() {} }
      locks.add(id)
      return {
        held: true,
        release() {
          locks.delete(id)
          released.push(id)
        },
      }
    },
    createAutosave: (s, sceneId) =>
      createAutosave({
        storage: s,
        sceneId,
        getDoc: () => doc,
        subscribeDoc: (cb) => {
          docListeners.add(cb)
          return () => void docListeners.delete(cb)
        },
        now: () => (opts.autosaveOnClock ? hooks.clock : 5),
        delayMs: 60_000,
      }),
    docs: {
      load: (d) => void (doc = d),
      setReadOnly: (on) => void (readOnly = on),
      isReadOnly: () => readOnly,
    },
    resetEditor: () => {},
    sceneEntered: (d) => void entered.push(d),
    now: () => hooks.clock,
  }
  const edit = (title: string) => {
    doc = { ...doc, metadata: { ...doc.metadata, title } }
    docListeners.forEach((l) => l())
  }
  return {
    deps,
    assets,
    session: createSceneSession(deps),
    files,
    writes,
    entered,
    hooks,
    locks,
    released,
    edit,
    readOnly: () => readOnly,
    doc: () => doc,
  }
}

async function bootedScene(opts?: Parameters<typeof setup>[0]) {
  const t = setup(opts)
  await t.session.boot()
  return { ...t, firstId: t.session.getView().sceneId! }
}

beforeEach(() => {
  localStorage.clear()
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => vi.restoreAllMocks())

it('boots editable only once the lock is held and autosave runs', async () => {
  const t = setup()
  expect(t.readOnly()).toBe(true)
  await t.session.boot()
  expect(t.readOnly()).toBe(false)
  expect(t.session.getView().autosave).not.toBeNull()
  expect(t.locks.has(t.session.getView().sceneId!)).toBe(true)
})

it('tells the editor about each scene it enters, and not about a recovery', async () => {
  const t = setup()
  await t.session.boot()
  expect(t.entered).toHaveLength(1)
  expect(t.entered[0]).toEqual(t.doc())
  await t.session.newScene()
  expect(t.entered).toHaveLength(2)
})

it('a new scene gets the bounds chosen for it, stored as it was opened; without a choice the default (M3 Task 5b)', async () => {
  const t = setup()
  await t.session.boot()
  expect(t.doc().bounds).toEqual({ width: 20, depth: 20, height: 8 })
  await t.session.newScene({ width: 6, depth: 6, height: 3 })
  expect(t.doc().bounds).toEqual({ width: 6, depth: 6, height: 3 })
  const stored = parseScene(t.files.get(t.session.getView().sceneId!)!.text)
  expect(stored.ok && stored.doc.bounds).toEqual({ width: 6, depth: 6, height: 3 })
  await t.session.newScene()
  expect(t.doc().bounds).toEqual({ width: 20, depth: 20, height: 8 })
})

it('tells the editor about the in-memory scene when storage is unavailable', async () => {
  const t = setup()
  const s = createSceneSession({ ...depsOf(t), openStorage: async () => Promise.reject(new StorageError('unavailable', 'no')) })
  await s.boot()
  expect(t.entered).toHaveLength(1)
})

it('boots read-only, without autosave, when another tab holds the scene', async () => {
  const t = await bootedScene({ lockHeld: false })
  expect(t.readOnly()).toBe(true)
  expect(t.session.getView()).toMatchObject({ autosave: null, banner: READ_ONLY_BANNER })
})

it.each([
  ['an unexpected error', new Error('boom')],
  ['a storage that exists but failed to open', new StorageError('failed', 'opfs broke')],
])('boots read-only with "Could not open your scene" and Retry when openStorage rejects with %s', async (_, error) => {
  const t = setup()
  let fail = true
  const s = createSceneSession({ ...depsOf(t), openStorage: async () => (fail ? Promise.reject(error) : t.deps.openStorage()) })
  await s.boot()
  expect(t.readOnly()).toBe(true)
  expect(s.getView()).toMatchObject({ banner: BOOT_FAILED_BANNER, bootFailed: true, autosave: null, storage: null, assets: null })
  expect(console.error).toHaveBeenCalledWith(error)
  expect(t.files.size).toBe(0)

  fail = false
  await s.boot() // Retry
  expect(t.readOnly()).toBe(false)
  expect(s.getView()).toMatchObject({ banner: null, bootFailed: false })
  expect(s.getView().autosave).not.toBeNull()
})

it('boots read-only with Retry when reading the last scene fails', async () => {
  const t = setup()
  localStorage.setItem(LAST_SCENE_KEY, 'x')
  const base = await t.deps.openStorage()
  const s = createSceneSession({ ...t.deps, openStorage: async () => ({ ...base, scenes: { ...base.scenes, read: async () => Promise.reject(new Error('io')) } }) })
  await s.boot()
  expect(t.readOnly()).toBe(true)
  expect(s.getView()).toMatchObject({ banner: BOOT_FAILED_BANNER, bootFailed: true })
})

it('runs an editable in-memory scene when storage is unavailable', async () => {
  const t = setup()
  const s = createSceneSession({ ...depsOf(t), openStorage: async () => Promise.reject(new StorageError('unavailable', 'no')) })
  await s.boot()
  expect(t.readOnly()).toBe(false)
  expect(s.getView()).toMatchObject({ banner: NO_STORAGE_BANNER, bootFailed: false, autosave: null })
  const assets = s.getView().assets!
  await assets.put('a'.repeat(64), new Blob(['x']))
  expect(await assets.list()).toEqual(['a'.repeat(64)]) // imports work for the session
  expect(t.doc().metadata.title).toBe('Untitled scene')
  expect(console.error).not.toHaveBeenCalled()
})

it('boot ends read-only with Retry when the lock request fails', async () => {
  const t = setup()
  t.hooks.failLock = true
  await t.session.boot()
  expect(t.readOnly()).toBe(true)
  expect(t.session.getView()).toMatchObject({ autosave: null, banner: BOOT_FAILED_BANNER, bootFailed: true })
})

it('a switch saves the old scene under its id and starts autosave for the new one', async () => {
  const t = await bootedScene()
  t.edit('Edited')
  await t.session.newScene()
  const view = t.session.getView()
  expect(view.sceneId).not.toBe(t.firstId)
  expect(parseScene(t.files.get(t.firstId)!.text)).toMatchObject({ ok: true, doc: { metadata: { title: 'Edited' } } })
  expect(t.released).toEqual([t.firstId])
  expect(t.locks.has(view.sceneId!)).toBe(true)
  expect(view.autosave).not.toBeNull()
  expect(localStorage.getItem(LAST_SCENE_KEY)).toBe(view.sceneId)
  expect(t.readOnly()).toBe(false)
  t.edit('Second')
  await view.autosave!.flush()
  expect(t.files.get(view.sceneId!)!.summary.title).toBe('Second')
})

it('an edit that arrives while the switch flush is writing is saved before teardown', async () => {
  const t = await bootedScene()
  t.edit('First edit')
  let open!: () => void
  t.hooks.gate = new Promise<void>((r) => (open = r))
  const switching = t.session.newScene()
  await vi.waitFor(() => expect(t.session.getView().autosave?.getStatus()).toBe('saving'))
  t.edit('Late edit')
  t.hooks.gate = undefined
  open()
  await switching
  expect(parseScene(t.files.get(t.firstId)!.text)).toMatchObject({ doc: { metadata: { title: 'Late edit' } } })
})

it('a refused switch leaves storage, the last-scene key, the lock and read-only state unchanged', async () => {
  const t = await bootedScene()
  const files = t.files.size
  t.edit('Unsaveable')
  t.hooks.failWrites = true
  await t.session.newScene()
  expect(t.session.getView()).toMatchObject({ sceneId: t.firstId, banner: UNSAVED_BANNER })
  expect(t.session.getView().autosave).not.toBeNull()
  expect(t.files.size).toBe(files)
  expect(localStorage.getItem(LAST_SCENE_KEY)).toBe(t.firstId)
  expect(t.locks.has(t.firstId)).toBe(true)
  expect(t.released).toEqual([])
  expect(t.readOnly()).toBe(false)
  // Once writes work again the same scene can be switched away from.
  t.hooks.failWrites = false
  await t.session.newScene()
  expect(t.session.getView().sceneId).not.toBe(t.firstId)
})

it('a failed remove during delete ends read-only with the truthful banner, never "Saved"', async () => {
  const t = await bootedScene()
  t.hooks.failRemove = true
  await t.session.deleteCurrent()
  expect(t.readOnly()).toBe(true)
  expect(t.session.getView()).toMatchObject({ autosave: null, banner: NOT_SAVING_BANNER })
  expect(t.locks.size).toBe(0)
})

it('delete removes the live scene, then releases its lock, then opens a new scene', async () => {
  const t = await bootedScene()
  await t.session.deleteCurrent()
  expect(t.files.has(t.firstId)).toBe(false)
  expect(t.session.getView().sceneId).not.toBe(t.firstId)
  expect(t.released).toEqual([t.firstId])
  expect(t.readOnly()).toBe(false)
})

it('a failed lock request while entering a new scene ends read-only with the truthful banner', async () => {
  const t = await bootedScene()
  t.hooks.failLock = true
  await t.session.newScene()
  expect(t.readOnly()).toBe(true)
  expect(t.session.getView()).toMatchObject({ autosave: null, banner: NOT_SAVING_BANNER })
  expect(t.locks.size).toBe(0)
})

it('does not write anything while the recovery dialog is showing', async () => {
  const t = setup()
  await t.session.boot()
  const id = t.session.getView().sceneId!
  t.files.set(id, { summary: { id, title: 'X', modified: 1 }, text: '{' })
  const second = createSceneSession(depsOf(t))
  const writesBefore = t.writes.length
  await second.boot()
  expect(second.getView().recovery).toMatchObject({ sceneId: id, reason: 'not-json' })
  expect(t.readOnly()).toBe(true)
  expect(t.writes).toHaveLength(writesBefore)
  expect(t.files.get(id)!.text).toBe('{')
})

// The deps object of a setup(), to build a second or variant session over the same fakes.
function depsOf(t: ReturnType<typeof setup>): SessionDeps {
  return t.deps
}

it('pressing Retry twice boots once: the tab stays editable and saving', async () => {
  const t = setup()
  let fail = true
  let opens = 0
  const s = createSceneSession({
    ...depsOf(t),
    openStorage: async () => {
      opens += 1
      return fail ? Promise.reject(new Error('boom')) : t.deps.openStorage()
    },
  })
  await s.boot()
  expect(s.getView().bootFailed).toBe(true)

  fail = false
  const first = s.boot() // Retry
  const second = s.boot() // Retry again before the first finishes
  await Promise.all([first, second])
  expect(opens).toBe(2)
  expect(t.readOnly()).toBe(false)
  expect(s.getView()).toMatchObject({ banner: null, bootFailed: false })
  expect(s.getView().autosave).not.toBeNull()
})

it('boot is a no-op once a scene is open', async () => {
  const t = await bootedScene()
  const before = t.session.getView()
  await t.session.boot()
  expect(t.session.getView()).toBe(before)
  expect(t.readOnly()).toBe(false)
})

describe('asset blobs', () => {
  const A = 'a'.repeat(64)
  const B = 'b'.repeat(64)
  const C = 'c'.repeat(64)

  /** Stores a scene as an earlier session would have saved it. */
  function seed(t: ReturnType<typeof setup>, id: string, ids: string[], modified: number) {
    t.files.set(id, { summary: { id, title: id, modified }, text: sceneTextWith(id, ids) })
  }
  const blob = (id: string) => new Blob([id])
  const bootOn = (t: ReturnType<typeof setup>, last: string) => {
    localStorage.setItem(LAST_SCENE_KEY, last)
    return t.session.boot()
  }

  it('after boot, marks unreferenced blobs and removes them on a boot a day later', async () => {
    const t = setup()
    seed(t, 's1', [A], 2)
    for (const id of [A, C]) await t.assets.put(id, blob(id))
    await bootOn(t, 's1')
    expect(await t.assets.list()).toEqual([A, C]) // first sight only marks
    t.hooks.clock += DAY + 1000
    const again = createSceneSession(t.deps)
    await again.boot()
    expect(await t.assets.list()).toEqual([A])
  })

  it('boot collects at most once per period', async () => {
    const t = setup()
    seed(t, 's1', [], 2)
    await bootOn(t, 's1')
    expect(t.hooks.listCalls).toBe(1)
    t.hooks.clock += DAY - 1000
    await createSceneSession(t.deps).boot()
    expect(t.hooks.listCalls).toBe(1)
    t.hooks.clock += 2000
    await createSceneSession(t.deps).boot()
    expect(t.hooks.listCalls).toBe(2)
  })

  it('deleting a scene collects at once, even inside the period, and a shared asset stays', async () => {
    const t = setup()
    seed(t, 's1', [A, B], 2)
    seed(t, 's2', [A], 1)
    for (const id of [A, B]) await t.assets.put(id, blob(id))
    await bootOn(t, 's1')
    t.hooks.clock += DAY + 1000 // blobs are old enough; the boot run was less than a period ago
    await t.session.deleteCurrent()
    expect(t.session.getView().sceneId).toBe('s2')
    expect((await t.assets.list()).sort()).toEqual([A, B]) // B marked now
    t.hooks.clock += DAY + 1000
    await t.session.newScene()
    await t.session.deleteCurrent()
    expect(await t.assets.list()).toEqual([A])
  })

  it('does not collect while this tab is read-only', async () => {
    const t = setup({ lockHeld: false })
    seed(t, 's1', [], 1)
    await t.assets.put(C, blob(C))
    await bootOn(t, 's1')
    expect(t.readOnly()).toBe(true)
    expect(t.hooks.listCalls).toBe(0)
    expect(localStorage.getItem('light-studio:assetGcMarks')).toBeNull()
  })

  it('does not collect while its autosave has unsaved changes', async () => {
    const t = setup()
    seed(t, 's1', [], 1)
    const s = createSceneSession({
      ...t.deps,
      createAutosave: (st, id) => ({ ...t.deps.createAutosave(st, id), getStatus: () => 'dirty' as const }),
    })
    localStorage.setItem(LAST_SCENE_KEY, 's1')
    await s.boot()
    expect(t.hooks.listCalls).toBe(0)
  })

  it('a scene with a missing blob boots editable and keeps its reference when saved', async () => {
    const t = setup()
    seed(t, 's1', [A], 1)
    await bootOn(t, 's1')
    expect(t.readOnly()).toBe(false)
    expect(referencedAssetIds(t.doc())).toEqual([A])
    t.edit('Renamed')
    await t.session.getView().autosave!.flush()
    expect(referencedAssetIds((parseScene(t.files.get('s1')!.text) as { doc: SceneDocument }).doc)).toEqual([A])
  })

  it('a scene whose blob cannot be read boots editable and keeps its reference when saved', async () => {
    const t = setup()
    seed(t, 's1', [A], 1)
    const base = await t.deps.openStorage()
    const broken = { ...base.assets, has: async () => true, get: async () => Promise.reject(new Error('unreadable')) }
    const s = createSceneSession({ ...t.deps, openStorage: async () => ({ ...base, assets: broken }) })
    localStorage.setItem(LAST_SCENE_KEY, 's1')
    await s.boot()
    expect(t.readOnly()).toBe(false)
    t.edit('Renamed')
    await s.getView().autosave!.flush()
    expect(referencedAssetIds((parseScene(t.files.get('s1')!.text) as { doc: SceneDocument }).doc)).toEqual([A])
    expect(await t.assets.list()).toEqual([])
  })

  it('drops asset entries nothing refers to when a scene is entered, and keeps the ones in use', async () => {
    const t = setup()
    const doc = sceneWith('s1', [A, B])
    const modelOfB = Object.values(doc.nodes).find((n) => n.kind === 'model' && n.assetId === B)!
    removeNode(doc, modelOfB.id)
    t.files.set('s1', { summary: { id: 's1', title: 's1', modified: 1 }, text: JSON.stringify(doc) })
    expect(Object.keys(doc.assets)).toEqual([A, B])
    await bootOn(t, 's1')
    expect(Object.keys(t.doc().assets)).toEqual([A])
  })

  it('a failing scene listing leaves the blobs and the marks alone and the tab editable', async () => {
    const t = setup()
    seed(t, 's1', [], 1)
    await t.assets.put(C, blob(C))
    const base = await t.deps.openStorage()
    const s = createSceneSession({
      ...t.deps,
      openStorage: async () => ({ ...base, scenes: { ...base.scenes, listIds: async () => Promise.reject(new Error('io')) } }),
    })
    localStorage.setItem(LAST_SCENE_KEY, 's1')
    await s.boot()
    expect(t.readOnly()).toBe(false)
    expect(console.error).toHaveBeenCalled()
    expect(await t.assets.list()).toEqual([C])
    expect(localStorage.getItem('light-studio:assetGcMarks')).toBeNull()
  })
})

it('deleting after opening a scene another tab holds does nothing: the session no longer holds a scene', async () => {
  const t = await bootedScene()
  const other = 'other-scene'
  const text = t.files.get(t.firstId)!.text
  t.files.set(other, { summary: { id: other, title: 'Theirs', modified: 2 }, text })
  t.hooks.heldElsewhere.add(other)
  await t.session.openById(other)
  expect(t.session.getView()).toMatchObject({ sceneId: other, banner: READ_ONLY_BANNER, autosave: null })
  expect(t.released).toEqual([t.firstId])
  await t.session.deleteCurrent()
  expect([...t.files.keys()].sort()).toEqual([t.firstId, other].sort()) // neither scene was removed
  expect(t.session.getView()).toMatchObject({ sceneId: other, banner: READ_ONLY_BANNER })
})

it('deleting while a recovery dialog shows does nothing to the scene that was left', async () => {
  const t = await bootedScene()
  const bad = 'bad-scene'
  t.files.set(bad, { summary: { id: bad, title: 'Bad', modified: 2 }, text: '{' })
  await t.session.openById(bad)
  expect(t.session.getView().recovery).toMatchObject({ sceneId: bad })
  await t.session.deleteCurrent()
  expect([...t.files.keys()].sort()).toEqual([t.firstId, bad].sort())
})

describe('booting', () => {
  it('is true until a scene is entered, then false', async () => {
    const t = setup()
    const s = createSceneSession(depsOf(t))
    expect(s.getView().booting).toBe(true)
    let open!: () => void
    const gate = new Promise<void>((r) => (open = r))
    const slow = createSceneSession({ ...depsOf(t), openStorage: async () => (await gate, t.deps.openStorage()) })
    const booting = slow.boot()
    await Promise.resolve()
    expect(slow.getView().booting).toBe(true)
    open()
    await booting
    expect(slow.getView().booting).toBe(false)
  })

  it('is false once a recovery dialog shows, when boot failed, when storage is absent and when the scene is read-only', async () => {
    const t = setup()
    const first = createSceneSession(depsOf(t))
    await first.boot()
    const id = first.getView().sceneId!
    t.files.set(id, { summary: { id, title: 'X', modified: 1 }, text: '{' })
    const recovering = createSceneSession(depsOf(t))
    await recovering.boot()
    expect(recovering.getView()).toMatchObject({ booting: false, recovery: expect.anything() })

    const failed = createSceneSession({ ...depsOf(t), openStorage: async () => Promise.reject(new Error('boom')) })
    await failed.boot()
    expect(failed.getView()).toMatchObject({ booting: false, bootFailed: true })

    const none = createSceneSession({ ...depsOf(t), openStorage: async () => Promise.reject(new StorageError('unavailable', 'no')) })
    await none.boot()
    expect(none.getView().booting).toBe(false)

    const held = await bootedScene({ lockHeld: false })
    expect(held.session.getView().booting).toBe(false)
  })

  it('is true again while Retry boots', async () => {
    const t = setup()
    let fail = true
    let open!: () => void
    const gate = new Promise<void>((r) => (open = r))
    const s = createSceneSession({ ...depsOf(t), openStorage: async () => (fail ? Promise.reject(new Error('boom')) : (await gate, t.deps.openStorage())) })
    await s.boot()
    expect(s.getView().booting).toBe(false)
    fail = false
    const retry = s.boot()
    await Promise.resolve()
    expect(s.getView().booting).toBe(true)
    open()
    await retry
    expect(s.getView().booting).toBe(false)
  })
})

describe('deleting the damaged scene from the recovery dialog', () => {
  async function recovering() {
    const t = await bootedScene()
    const bad = 'bad-scene'
    t.files.set(bad, { summary: { id: bad, title: 'Bad', modified: 1 }, text: '{' })
    localStorage.setItem(LAST_SCENE_KEY, bad)
    const s = createSceneSession(depsOf(t))
    await s.boot()
    expect(s.getView().recovery).toMatchObject({ sceneId: bad })
    return { ...t, s, bad }
  }

  it('removes the damaged file and opens the newest remaining scene', async () => {
    const t = await recovering()
    await t.s.deleteRecovered()
    expect(t.files.has(t.bad)).toBe(false)
    expect(t.files.has(t.firstId)).toBe(true)
    expect(t.s.getView()).toMatchObject({ sceneId: t.firstId, recovery: null })
    expect(t.readOnly()).toBe(false)
  })

  it('opens a new scene when none remains', async () => {
    const t = await recovering()
    t.files.delete(t.firstId)
    await t.s.deleteRecovered()
    expect(t.files.has(t.bad)).toBe(false)
    expect(t.files.size).toBe(1)
    expect(t.s.getView().sceneId).not.toBeNull()
    expect(t.s.getView().recovery).toBeNull()
  })

  it('leaves the file and the dialog when another tab holds that scene', async () => {
    const t = await recovering()
    t.hooks.heldElsewhere.add(t.bad)
    await t.s.deleteRecovered()
    expect(t.files.has(t.bad)).toBe(true)
    expect(t.s.getView().recovery).toMatchObject({ sceneId: t.bad, deleteFailed: true })
    expect(t.s.getView().banner).toBeNull() // the message belongs in the dialog, and there is no "current scene" to speak of
  })

  it('leaves the file and the dialog, with the failure flagged, when removing throws; a second try can succeed', async () => {
    const t = await recovering()
    t.hooks.failRemove = true
    await t.s.deleteRecovered()
    expect(t.files.has(t.bad)).toBe(true)
    expect(t.s.getView().recovery).toMatchObject({ sceneId: t.bad, deleteFailed: true })
    expect(t.s.getView().banner).toBeNull()
    t.hooks.failRemove = false
    await t.s.deleteRecovered()
    expect(t.files.has(t.bad)).toBe(false)
    expect(t.s.getView().recovery).toBeNull()
  })

  it('carries the scene title from the stored summary, or null when there is none', async () => {
    const t = await recovering()
    expect(t.s.getView().recovery).toMatchObject({ title: 'Bad' })
    t.files.set('orphan', { summary: { id: 'orphan', title: 'x', modified: 1 }, text: '{' })
    t.files.delete('orphan')
    localStorage.setItem(LAST_SCENE_KEY, 'orphan')
    t.files.set('orphan', { summary: { id: 'other', title: 'x', modified: 1 }, text: '{' }) // listed under another id
    const s2 = createSceneSession(depsOf(t))
    await s2.boot()
    expect(s2.getView().recovery).toMatchObject({ sceneId: 'orphan', title: null })
  })

  it('does nothing when no recovery dialog is showing', async () => {
    const t = await bootedScene()
    await t.session.deleteRecovered()
    expect(t.files.has(t.firstId)).toBe(true)
  })
})

describe('a copy of the IndexedDB scenes into OPFS that does not finish (a tablet moving to file storage)', () => {
  const BLOB = 'd'.repeat(64)
  const UNUSED = 'e'.repeat(64)
  beforeEach(() => {
    globalThis.indexedDB = new IDBFactory()
  })
  afterEach(() => vi.unstubAllGlobals())

  function stubOpfs(opts: Parameters<typeof fakeOpfsRoot>[0] = {}) {
    const opfs = fakeOpfsRoot(opts)
    class WritableHandle {}
    ;(WritableHandle.prototype as unknown as Record<string, unknown>).createWritable = () => {}
    vi.stubGlobal('FileSystemFileHandle', WritableHandle)
    vi.stubGlobal('navigator', { storage: { getDirectory: async () => opfs.root, persist: async () => true } })
    return opfs
  }

  /** What the IndexedDB backend holds: the user's scene and its model file, and the pointer to it. */
  async function userScenesInIdb() {
    await createIdbAssets().put(BLOB, new Blob(['model bytes']))
    await createIdbStorage().write({ id: 'mine', title: 'My set', modified: 7 }, sceneTextWith('My set', [BLOB]))
    localStorage.setItem(LAST_SCENE_KEY, 'mine')
    localStorage.setItem(BACKEND_KEY, 'idb')
  }

  async function bootOn(t: ReturnType<typeof setup>) {
    const s = createSceneSession({ ...depsOf(t), openStorage })
    await s.boot()
    return s
  }

  it('a full disk: the user works on IndexedDB with every scene and is told the move will be tried again; a later boot with space completes it, records OPFS and opens the last scene', async () => {
    await userScenesInIdb()
    let full = true
    const opfs = stubOpfs({ failWrite: (data) => (full && typeof data !== 'string' ? new DOMException('full', 'QuotaExceededError') : undefined) })

    const t = setup()
    const s = await bootOn(t)
    expect(s.getView()).toMatchObject({ banner: MOVE_PENDING_BANNER, bootFailed: false, sceneId: 'mine', booting: false })
    expect(MOVE_PENDING_BANNER).toBe("Your scenes are still in this browser's older storage. Moving them will be tried again next time.")
    expect(t.readOnly()).toBe(false)
    expect(t.doc().metadata.title).toBe('My set')
    expect(Object.keys(t.doc().assets)).toEqual([BLOB])
    expect(await s.getView().assets!.has(BLOB)).toBe(true)
    expect(opfs.files.size).toBe(0)
    expect(localStorage.getItem(BACKEND_KEY)).toBe('idb')
    expect((await s.getView().storage!.list()).map((x) => x.id)).toEqual(['mine'])

    // An edit is saved where the scene is: in IndexedDB.
    t.edit('My set, lit')
    s.flushNow()
    await vi.waitFor(async () => expect(parseScene(await createIdbStorage().read('mine'))).toMatchObject({ ok: true, doc: { metadata: { title: 'My set, lit' } } }))

    full = false // the user freed some space; the next start moves the scenes
    const t2 = setup()
    const s2 = await bootOn(t2)
    expect(s2.getView()).toMatchObject({ banner: null, bootFailed: false, sceneId: 'mine' })
    expect(t2.readOnly()).toBe(false)
    expect(t2.doc().metadata.title).toBe('My set, lit')
    expect(opfs.files.has('mine.scene.json')).toBe(true)
    expect(opfs.blobs.has(BLOB)).toBe(true)
    expect(localStorage.getItem(LAST_SCENE_KEY)).toBe('mine')
    expect(localStorage.getItem(BACKEND_KEY)).toBe('opfs')
  })

  it('an unreadable IndexedDB blob: the user opens their scenes on IndexedDB and is told the move will be tried again', async () => {
    await userScenesInIdb()
    await createIdbStorage().write({ id: 'other', title: 'Other set', modified: 3 }, sceneTextWith('Other set', []))
    const realGet = IDBObjectStore.prototype.get
    vi.spyOn(IDBObjectStore.prototype, 'get').mockImplementation(function (this: IDBObjectStore, key: IDBValidKey | IDBKeyRange) {
      if (key === BLOB) throw new DOMException('The file could not be read', 'NotReadableError')
      return realGet.call(this, key)
    })
    stubOpfs()
    const t = setup()
    const s = await bootOn(t)
    expect(s.getView()).toMatchObject({ banner: MOVE_PENDING_BANNER, bootFailed: false, sceneId: 'mine' })
    expect(t.readOnly()).toBe(false)
    expect(t.doc().metadata.title).toBe('My set')
    await s.openById('other')
    expect(s.getView()).toMatchObject({ banner: MOVE_PENDING_BANNER, sceneId: 'other' }) // still true after a switch
    expect(t.doc().metadata.title).toBe('Other set')
    expect(localStorage.getItem(BACKEND_KEY)).toBe('idb')
  })

  it('IndexedDB failing to open while OPFS works, with IndexedDB remembered: start-up fails with Retry, so a stale OPFS copy is never edited (boots A, B, C)', async () => {
    // Boot A: the copy writes 'mine' to OPFS, then fails on 'other'; the user edits 'mine' on IndexedDB at t1.
    await userScenesInIdb()
    await createIdbStorage().write({ id: 'other', title: 'Other set', modified: 3 }, sceneTextWith('Other set', []))
    let failOther = true
    const opfs = stubOpfs({ failWrite: (data) => (failOther && typeof data === 'string' && data.includes('Other set') ? new Error('disk error') : undefined) })
    const clocked = (t: ReturnType<typeof setup>): SessionDeps => ({ ...depsOf(t), openStorage })
    const a = setup({ autosaveOnClock: true })
    a.hooks.clock = 1_000
    const sA = createSceneSession(clocked(a))
    await sA.boot()
    expect(sA.getView()).toMatchObject({ banner: MOVE_PENDING_BANNER, sceneId: 'mine' })
    expect(opfs.files.has('mine.scene.json')).toBe(true) // the copy reached it before failing
    a.edit('Edited at t1')
    await sA.getView().autosave!.flush()
    expect(parseScene(await createIdbStorage().read('mine'))).toMatchObject({ ok: true, doc: { metadata: { title: 'Edited at t1' } } })

    // Boot B: IndexedDB will not open. The app must not open the stale OPFS copy of 'mine' for editing.
    const opfsBefore = new Map(opfs.files)
    const blobsBefore = new Map(opfs.blobs)
    const broken = vi.spyOn(IDBFactory.prototype, 'open').mockImplementation(() => {
      throw new Error('idb broken')
    })
    const b = setup({ autosaveOnClock: true })
    b.hooks.clock = 2_000
    const sB = createSceneSession(clocked(b))
    await sB.boot()
    expect(sB.getView()).toMatchObject({ banner: BOOT_FAILED_BANNER, bootFailed: true, sceneId: null, autosave: null, booting: false })
    expect(b.readOnly()).toBe(true)
    expect(b.entered).toHaveLength(0)
    expect(opfs.files).toEqual(opfsBefore)
    expect(opfs.blobs).toEqual(blobsBefore)
    expect(localStorage.getItem(LAST_SCENE_KEY)).toBe('mine')
    expect(localStorage.getItem(BACKEND_KEY)).toBe('idb')

    // Boot C: IndexedDB opens again and the disk has room: the copy completes with the t1 edits, and 'mine' opens with them.
    broken.mockRestore()
    expect(parseScene(await createIdbStorage().read('mine'))).toMatchObject({ ok: true, doc: { metadata: { title: 'Edited at t1' } } })
    failOther = false
    const c = setup({ autosaveOnClock: true })
    const sC = createSceneSession(clocked(c))
    await sC.boot()
    expect(sC.getView()).toMatchObject({ banner: null, bootFailed: false, sceneId: 'mine' })
    expect(c.doc().metadata.title).toBe('Edited at t1')
    expect(parseScene(String(opfs.files.get('mine.scene.json')))).toMatchObject({ ok: true, doc: { metadata: { title: 'Edited at t1' } } })
    expect(localStorage.getItem(BACKEND_KEY)).toBe('opfs')
  })

  it('IndexedDB failing to open while OPFS works, with no backend remembered: the app runs on OPFS with no banner', async () => {
    await createIdbStorage().write({ id: 'stray', title: 'Stray', modified: 1 }, sceneTextWith('Stray', []))
    const opfs = stubOpfs()
    vi.spyOn(IDBFactory.prototype, 'open').mockImplementation(() => {
      throw new Error('idb broken')
    })
    const t = setup()
    const s = await bootOn(t)
    expect(s.getView()).toMatchObject({ banner: null, bootFailed: false })
    expect(t.readOnly()).toBe(false)
    expect(opfs.files.has(`${s.getView().sceneId}.scene.json`)).toBe(true)
    expect(localStorage.getItem(BACKEND_KEY)).toBeNull()
  })

  it('asset collection when IndexedDB will not open and no backend was remembered runs on OPFS only: an unused OPFS blob goes, the IndexedDB blobs are untouched', async () => {
    // IndexedDB holds a scene and a blob it could not hand over; OPFS holds the user's scene with its model and an unused blob.
    await createIdbAssets().put(UNUSED, new Blob(['idb only']))
    await createIdbStorage().write({ id: 'stray', title: 'Stray', modified: 1 }, sceneTextWith('Stray', [UNUSED]))
    const opfs = stubOpfs()
    await createOpfsAssets(opfs.handle).put(BLOB, new Blob(['model bytes']))
    await createOpfsAssets(opfs.handle).put(UNUSED, new Blob(['unused in opfs']))
    await createOpfsStorage(opfs.handle).write({ id: 'mine', title: 'My set', modified: 7 }, sceneTextWith('My set', [BLOB]))
    localStorage.setItem(LAST_SCENE_KEY, 'mine')
    const broken = vi.spyOn(IDBFactory.prototype, 'open').mockImplementation(() => {
      throw new Error('idb broken')
    })
    const t = setup()
    t.hooks.clock = Date.now() + 2 * DAY // the OPFS blobs were stored at the fake files' time, long ago
    const s = await bootOn(t)
    expect(s.getView()).toMatchObject({ banner: null, sceneId: 'mine' })
    const t2 = setup()
    t2.hooks.clock = t.hooks.clock + DAY + 1000
    const s2 = await bootOn(t2)
    expect(s2.getView()).toMatchObject({ banner: null, sceneId: 'mine' })
    expect(opfs.blobs.has(UNUSED)).toBe(false) // unreferenced by every OPFS scene, seen twice a day apart
    expect(opfs.blobs.has(BLOB)).toBe(true)
    expect(localStorage.getItem(BACKEND_KEY)).toBeNull()
    broken.mockRestore()
    expect(await createIdbAssets().has(UNUSED)).toBe(true) // the IndexedDB copy is not touched
  })

  it('asset collection while the move is pending runs on IndexedDB only: an unused IndexedDB blob goes, the OPFS copies are untouched', async () => {
    await userScenesInIdb()
    await createIdbAssets().put(UNUSED, new Blob(['unused']))
    const opfs = stubOpfs({ failWrite: (data) => (typeof data === 'string' && data.includes('My set') ? new Error('disk error') : undefined) })
    const t = setup()
    t.hooks.clock = Date.now() + 2 * DAY // blobs were stored just now, in real time
    const s = await bootOn(t)
    expect(s.getView()).toMatchObject({ banner: MOVE_PENDING_BANNER, sceneId: 'mine' })
    expect(opfs.blobs.has(BLOB) && opfs.blobs.has(UNUSED)).toBe(true) // blobs go first, then the scene failed
    const t2 = setup()
    t2.hooks.clock = t.hooks.clock + DAY + 1000
    const s2 = await bootOn(t2)
    expect(s2.getView()).toMatchObject({ banner: MOVE_PENDING_BANNER, sceneId: 'mine' })
    await vi.waitFor(async () => expect(await createIdbAssets().has(UNUSED)).toBe(false))
    expect(await createIdbAssets().has(BLOB)).toBe(true)
    expect(opfs.blobs.has(UNUSED)).toBe(true)
    expect(opfs.blobs.has(BLOB)).toBe(true)
  })
})
