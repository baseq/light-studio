// @vitest-environment jsdom
import { createEmptyScene } from '../core/schema/factory'
import { parseScene } from '../core/schema/parse'
import type { SceneDocument } from '../core/schema/types'
import { StorageError, type SceneStorage, type SceneSummary } from '../storage'
import { createAutosave } from '../storage/autosave'
import { LAST_SCENE_KEY } from './boot'
import {
  BOOT_FAILED_BANNER,
  createSceneSession,
  NOT_SAVING_BANNER,
  NO_STORAGE_BANNER,
  READ_ONLY_BANNER,
  UNSAVED_BANNER,
  type SessionDeps,
} from './sceneSession'

function setup(opts: { lockHeld?: boolean } = {}) {
  const files = new Map<string, { summary: SceneSummary; text: string }>()
  const writes: { id: string; title: string }[] = []
  const hooks: { failWrites: boolean; failRemove: boolean; failLock: boolean; gate?: Promise<void> } = {
    failWrites: false,
    failRemove: false,
    failLock: false,
  }
  const storage: SceneStorage = {
    list: async () => [...files.values()].map((v) => v.summary).sort((a, b) => b.modified - a.modified),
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
  let doc: SceneDocument = createEmptyScene('placeholder', 0)
  let readOnly = true
  const docListeners = new Set<() => void>()
  const locks = new Set<string>()
  const released: string[] = []
  const deps: SessionDeps = {
    openStorage: async () => storage,
    acquireLock: async (id) => {
      if (hooks.failLock) throw new Error('lock failed')
      if (opts.lockHeld === false) return { held: false, release() {} }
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
    now: () => 5,
  }
  const edit = (title: string) => {
    doc = { ...doc, metadata: { ...doc.metadata, title } }
    docListeners.forEach((l) => l())
  }
  return {
    deps,
    session: createSceneSession(deps),
    files,
    writes,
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
  expect(s.getView()).toMatchObject({ banner: BOOT_FAILED_BANNER, bootFailed: true, autosave: null, storage: null })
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
  const s = createSceneSession({ ...t.deps, openStorage: async () => ({ ...base, read: async () => Promise.reject(new Error('io')) }) })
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
