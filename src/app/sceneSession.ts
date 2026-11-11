import { createEmptyScene } from '../core/schema/factory'
import type { SceneDocument } from '../core/schema/types'
import { StorageError, type SceneStorage } from '../storage'
import type { Autosave } from '../storage/autosave'
import { bootScene, createScene, openScene, rememberScene, type BootResult } from './boot'

export type Recovery = Extract<BootResult, { kind: 'recovery' }>

export type SessionView = {
  storage: SceneStorage | null
  sceneId: string | null
  autosave: Autosave | null
  banner: string | null
  /** Boot failed for a reason other than missing storage: the banner offers Retry, which calls `boot()` again. */
  bootFailed: boolean
  recovery: Recovery | null
}

export type SessionDeps = {
  openStorage(): Promise<SceneStorage>
  acquireLock(sceneId: string): Promise<{ held: boolean; release(): void }>
  createAutosave(storage: SceneStorage, sceneId: string): Autosave
  docs: { load(doc: SceneDocument): void; setReadOnly(on: boolean): void; isReadOnly(): boolean }
  resetEditor(): void
  now(): number
}

export const READ_ONLY_BANNER = 'This scene is open in another tab. This tab is read-only.'
export const NO_STORAGE_BANNER = 'This browser is not allowing storage. Your work will not be saved.'
export const BOOT_FAILED_BANNER = 'Could not open your scene.'
export const NOT_CHANGED_BANNER = 'That did not work. Your current scene was not changed.'
export const UNSAVED_BANNER = 'Your latest changes are not saved yet. Retry saving, then try again.'
export const NOT_SAVING_BANNER = 'Something went wrong. This scene is not being saved and can no longer be edited. Open or create a scene to continue.'

class UnsavedChangesError extends Error {}

const MAX_FLUSH_ROUNDS = 10

export type SceneSession = {
  getView(): SessionView
  subscribe(listener: () => void): () => void
  boot(): Promise<void>
  newScene(): Promise<void>
  openById(id: string): Promise<void>
  deleteCurrent(): Promise<void>
  /** Writes pending edits now (page hide). */
  flushNow(): void
}

/**
 * Owns the open scene's lifecycle: lock, autosave, recovery, switching. React-free.
 * Invariant: the document is editable only while a scene is entered (loaded, lock held,
 * autosave running) or when storage is absent or denied (an in-memory scene with nothing to lose).
 */
export function createSceneSession(deps: SessionDeps): SceneSession {
  const { docs } = deps
  let view: SessionView = { storage: null, sceneId: null, autosave: null, banner: null, bootFailed: false, recovery: null }
  const listeners = new Set<() => void>()
  const setView = (next: Partial<SessionView>) => {
    view = { ...view, ...next }
    listeners.forEach((l) => l())
  }

  let live: { autosave: Autosave | null; release: () => void; sceneId: string | null } = { autosave: null, release: () => {}, sceneId: null }
  let queue: Promise<void> = Promise.resolve()
  /** True once a boot has ended in any state other than "failed, offer Retry". Further boots are no-ops. */
  let booted = false
  const enqueue = (task: () => Promise<void>): Promise<void> => {
    queue = queue.then(task).catch((e: unknown) => {
      console.error(e)
      failure()
    })
    return queue
  }

  const release = () => {
    const r = live.release
    live = { ...live, release: () => {} }
    r()
  }

  function dropAutosave() {
    live.autosave?.dispose()
    live = { ...live, autosave: null }
  }

  /** Whatever was in progress broke after the old scene was given up: say so and stop editing. */
  function failure() {
    docs.setReadOnly(true)
    dropAutosave()
    release()
    live = { autosave: null, release: () => {}, sceneId: null }
    setView({ sceneId: null, autosave: null, recovery: null, banner: NOT_SAVING_BANNER })
  }

  /** Writes everything pending. Throws if it cannot. The caller has made the document read-only. */
  async function settle() {
    const autosave = live.autosave
    if (!autosave) return
    for (let i = 0; i < MAX_FLUSH_ROUNDS; i++) {
      await autosave.flush()
      const status = autosave.getStatus()
      if (status === 'saved') return
      if (status === 'error') break
    }
    throw new UnsavedChangesError()
  }

  async function enter(storage: SceneStorage, result: BootResult) {
    deps.resetEditor()
    if (result.kind === 'recovery') {
      docs.setReadOnly(true)
      docs.load(createEmptyScene('Untitled scene', 0))
      setView({ storage, sceneId: null, autosave: null, banner: null, recovery: result })
      return
    }
    docs.load(result.doc)
    const lock = await deps.acquireLock(result.sceneId)
    if (!lock.held) {
      docs.setReadOnly(true)
      rememberScene(result.sceneId)
      setView({ storage, sceneId: result.sceneId, autosave: null, banner: READ_ONLY_BANNER, recovery: null })
      return
    }
    live = { autosave: null, release: lock.release, sceneId: result.sceneId }
    const autosave = deps.createAutosave(storage, result.sceneId)
    live = { ...live, autosave }
    rememberScene(result.sceneId)
    docs.setReadOnly(false)
    setView({ storage, sceneId: result.sceneId, autosave, banner: null, recovery: null })
  }

  /** Saves the open scene, produces the next one, then swaps. A refusal changes nothing. */
  async function switchTo(storage: SceneStorage, produce: () => Promise<BootResult>) {
    const wasReadOnly = docs.isReadOnly()
    docs.setReadOnly(true) // no edit can arrive while the old scene is being saved
    let result: BootResult
    try {
      await settle()
      result = await produce()
    } catch (e) {
      docs.setReadOnly(wasReadOnly)
      if (!(e instanceof UnsavedChangesError)) console.error(e)
      setView({ banner: e instanceof UnsavedChangesError ? UNSAVED_BANNER : NOT_CHANGED_BANNER })
      return
    }
    dropAutosave()
    release()
    await enter(storage, result)
  }

  const storageOrNull = () => view.storage

  return {
    getView: () => view,
    subscribe(l) {
      listeners.add(l)
      return () => void listeners.delete(l)
    },
    boot() {
      return enqueue(async () => {
        // A second Retry queued behind a successful one must not boot again: it would find this
        // tab's own lock held and wrongly end read-only.
        if (booted) return
        docs.setReadOnly(true)
        try {
          const storage = await deps.openStorage()
          await enter(storage, await bootScene(storage, deps.now))
          booted = true
          setView({ bootFailed: false })
        } catch (e) {
          dropAutosave()
          release()
          live = { autosave: null, release: () => {}, sceneId: null }
          if (e instanceof StorageError && e.code === 'unavailable') {
            // Storage is absent or denied: nothing to lose and nothing to lock, so edit an in-memory scene.
            deps.resetEditor()
            docs.load(createEmptyScene('Untitled scene', deps.now()))
            docs.setReadOnly(false)
            booted = true
            setView({ storage: null, sceneId: null, autosave: null, recovery: null, bootFailed: false, banner: NO_STORAGE_BANNER })
            return
          }
          // Anything else may be transient or a bug: keep the stored scene safe and offer Retry.
          console.error(e)
          docs.setReadOnly(true)
          setView({ storage: null, sceneId: null, autosave: null, recovery: null, bootFailed: true, banner: BOOT_FAILED_BANNER })
        }
      })
    },
    newScene() {
      return enqueue(async () => {
        const s = storageOrNull()
        if (s) await switchTo(s, () => createScene(s, deps.now))
      })
    },
    openById(id) {
      return enqueue(async () => {
        const s = storageOrNull()
        if (s) await switchTo(s, () => openScene(s, id))
      })
    },
    deleteCurrent() {
      return enqueue(async () => {
        const s = storageOrNull()
        const id = live.sceneId
        if (!s || id === null) return
        docs.setReadOnly(true)
        dropAutosave() // the scene is going away: never write it again
        await s.remove(id) // a failure lands in failure(), which releases the lock
        release()
        const [newest] = await s.list()
        await enter(s, newest ? await openScene(s, newest.id) : await createScene(s, deps.now))
      })
    },
    flushNow() {
      void live.autosave?.flush()
    },
  }
}
