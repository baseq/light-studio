// @vitest-environment jsdom
import { IDBFactory } from 'fake-indexeddb'
import 'fake-indexeddb/auto'
import { createEmptyScene } from '../core/schema/factory'
import { parseScene } from '../core/schema/parse'
import type { SceneDocument } from '../core/schema/types'
import { BACKEND_KEY, createIdbAssets, createIdbStorage, createMemoryAssets, openStorage, StorageError, type AppStorage, type SceneStorage, type SceneSummary } from '../storage'
import { fakeOpfsRoot } from '../storage/testing/fakeOpfs'
import { sceneTextWith, sceneWith } from '../storage/testing/testScene'
import { removeNode, referencedAssetIds } from '../core/scene/edit'
import { createAutosave } from '../storage/autosave'
import { LAST_SCENE_KEY } from './boot'
import {
  BOOT_FAILED_BANNER,
  COPY_FAILED_BANNER,
  createSceneSession,
  NOT_SAVING_BANNER,
  NO_STORAGE_BANNER,
  READ_ONLY_BANNER,
  UNSAVED_BANNER,
  type SessionDeps,
} from './sceneSession'

const T0 = 1_000_000_000_000
const DAY = 24 * 60 * 60 * 1000

function setup(opts: { lockHeld?: boolean } = {}) {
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
        now: () => 5,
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
  beforeEach(() => {
    globalThis.indexedDB = new IDBFactory()
  })
  afterEach(() => vi.unstubAllGlobals())

  it('is a boot failure with its own banner and Retry: nothing is created, nothing is listed, the last-scene pointer stays; with space, Retry opens the last scene', async () => {
    // What the IndexedDB fallback holds: the user's scene and its model file, and the pointer to it.
    await createIdbAssets().put(BLOB, new Blob(['model bytes']))
    await createIdbStorage().write({ id: 'mine', title: 'My set', modified: 7 }, sceneTextWith('My set', [BLOB]))
    localStorage.setItem(LAST_SCENE_KEY, 'mine')
    localStorage.setItem(BACKEND_KEY, 'idb')
    let full = true
    const opfs = fakeOpfsRoot({ failWrite: (data) => (full && typeof data !== 'string' ? new DOMException('full', 'QuotaExceededError') : undefined) })
    class WritableHandle {}
    ;(WritableHandle.prototype as unknown as Record<string, unknown>).createWritable = () => {}
    vi.stubGlobal('FileSystemFileHandle', WritableHandle)
    vi.stubGlobal('navigator', { storage: { getDirectory: async () => opfs.root, persist: async () => true } })

    const t = setup()
    const s = createSceneSession({ ...depsOf(t), openStorage })
    await s.boot()
    expect(t.readOnly()).toBe(true)
    expect(s.getView()).toMatchObject({ banner: COPY_FAILED_BANNER, bootFailed: true, storage: null, assets: null, sceneId: null, autosave: null, booting: false })
    expect(COPY_FAILED_BANNER).toBe("Your scenes could not be moved to this browser's file storage. Free some space, then retry.")
    expect(t.entered).toHaveLength(0) // no scene, new or old, was entered
    expect(opfs.files.size).toBe(0) // and none was written to OPFS
    expect(localStorage.getItem(LAST_SCENE_KEY)).toBe('mine')
    expect(localStorage.getItem(BACKEND_KEY)).toBe('idb')

    full = false // the user freed some space
    await s.boot() // Retry
    expect(s.getView()).toMatchObject({ banner: null, bootFailed: false, sceneId: 'mine' })
    expect(t.readOnly()).toBe(false)
    expect(t.doc().metadata.title).toBe('My set')
    expect(Object.keys(t.doc().assets)).toEqual([BLOB])
    expect(opfs.blobs.has(BLOB)).toBe(true)
    expect(localStorage.getItem(LAST_SCENE_KEY)).toBe('mine')
    expect(localStorage.getItem(BACKEND_KEY)).toBe('opfs')
  })
})
