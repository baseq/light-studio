import { produce } from 'immer'
import { createEmptyScene } from '../core/schema/factory'
import type { Bounds, SceneDocument } from '../core/schema/types'
import { pruneAssets } from '../core/scene/edit'
import { ASSET_GC_LAST_RUN_KEY, ASSET_GC_WAIT_MS } from '../storage/assetGc'
import { createMemoryAssets, removeUnreferencedAssets, StorageError, type AppStorage, type AssetStorage, type OpenedStorage, type SceneStorage } from '../storage'
import type { Autosave } from '../storage/autosave'
import { bootScene, createScene, openScene, rememberScene, type BootResult } from './boot'

export type Recovery = Extract<BootResult, { kind: 'recovery' }> & {
  /** The scene's title from the stored summary, when it can be read; the damaged file itself cannot be trusted for it. */
  title: string | null
  /** The last attempt to delete this scene failed (it may be open in another tab). */
  deleteFailed?: boolean
}

export type SessionView = {
  storage: SceneStorage | null
  /** Where model and HDRI files live. In-memory when the browser allows no storage; null while no scene is open for editing. */
  assets: AssetStorage | null
  sceneId: string | null
  autosave: Autosave | null
  banner: string | null
  /** Boot failed for a reason other than missing storage: the banner offers Retry, which calls `boot()` again. */
  bootFailed: boolean
  recovery: Recovery | null
  /** True from the start until the first boot has entered a scene, shown a recovery dialog or failed (Retry makes it true again). */
  booting: boolean
}

export type SessionDeps = {
  openStorage(): Promise<OpenedStorage>
  acquireLock(sceneId: string): Promise<{ held: boolean; release(): void }>
  createAutosave(storage: SceneStorage, sceneId: string): Autosave
  docs: { load(doc: SceneDocument): void; setReadOnly(on: boolean): void; isReadOnly(): boolean }
  resetEditor(): void
  /** Called with the document of every scene that is entered, after the editor was reset. */
  sceneEntered(doc: SceneDocument): void
  now(): number
}

export const READ_ONLY_BANNER = 'This scene is open in another tab. This tab is read-only.'
export const NO_STORAGE_BANNER = 'This browser is not allowing storage. Your work will not be saved.'
export const BOOT_FAILED_BANNER = 'Could not open your scene.'
export const MOVE_PENDING_BANNER = "Your scenes are still in this browser's older storage. Moving them will be tried again next time."
export const NOT_CHANGED_BANNER = 'That did not work. Your current scene was not changed.'
export const UNSAVED_BANNER = 'Your latest changes are not saved yet. Retry saving, then try again.'
export const NOT_SAVING_BANNER = 'Something went wrong. This scene is not being saved and can no longer be edited. Open or create a scene to continue.'

class UnsavedChangesError extends Error {}

const MAX_FLUSH_ROUNDS = 10

export type SceneSession = {
  getView(): SessionView
  subscribe(listener: () => void): () => void
  boot(): Promise<void>
  /** Makes a new empty scene with `bounds` (the New scene dialog's choice; the default without) and opens it. */
  newScene(bounds?: Bounds): Promise<void>
  openById(id: string): Promise<void>
  deleteCurrent(): Promise<void>
  /** Removes the damaged scene the recovery dialog is about, then opens the newest remaining scene or a new one. */
  deleteRecovered(): Promise<void>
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
  let view: SessionView = { storage: null, assets: null, sceneId: null, autosave: null, banner: null, bootFailed: false, recovery: null, booting: true }
  const listeners = new Set<() => void>()
  const setView = (next: Partial<SessionView>) => {
    view = { ...view, ...next }
    listeners.forEach((l) => l())
  }

  let live: { autosave: Autosave | null; release: () => void; sceneId: string | null } = { autosave: null, release: () => {}, sceneId: null }
  /** Opened by boot; used for garbage collection (only ever on this store: another store's blobs are never touched). */
  let app: AppStorage | null = null
  /** Shown while a scene is open for editing and nothing more urgent is: the move of the scenes into OPFS is still pending. */
  let notice: string | null = null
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
    // Giving up the lock is giving up the scene: `deleteCurrent` must never act on one this tab no longer holds.
    live = { ...live, release: () => {}, sceneId: null }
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
    setView({ assets: null, sceneId: null, autosave: null, recovery: null, banner: NOT_SAVING_BANNER, booting: false })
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

  /**
   * Deletes stored blobs no scene has referred to for a day (see removeUnreferencedAssets). Runs only in the queue
   * (so never during a switch, delete or boot), only when this tab can write, and only when nothing of this tab's
   * is waiting to be saved. After boot it runs at most once per wait period; after a scene delete, always.
   */
  async function collectAssets(afterBoot: boolean) {
    if (!app || docs.isReadOnly() || live.autosave?.getStatus() !== 'saved') return
    try {
      const now = deps.now()
      if (afterBoot) {
        const last = Number(localStorage.getItem(ASSET_GC_LAST_RUN_KEY))
        if (Number.isFinite(last) && last > 0 && now - last < ASSET_GC_WAIT_MS) return
      }
      await removeUnreferencedAssets(app, now)
      localStorage.setItem(ASSET_GC_LAST_RUN_KEY, String(now))
    } catch (e) {
      console.error(e) // storage is left as it was; a later run tries again
    }
  }

  async function enter(storage: AppStorage, result: BootResult) {
    const { scenes, assets } = storage
    deps.resetEditor()
    if (result.kind === 'recovery') {
      docs.setReadOnly(true)
      docs.load(createEmptyScene('Untitled scene', 0))
      let title: string | null = null
      try {
        title = (await scenes.list()).find((s) => s.id === result.sceneId)?.title ?? null
      } catch {
        // the id is shown instead
      }
      setView({ storage: scenes, assets, sceneId: null, autosave: null, banner: null, recovery: { ...result, title }, booting: false })
      return
    }
    // Entry is the one moment undo cannot cross: nothing is editable yet and `load` clears history.
    // Dropping unused asset entries anywhere else would let an undo restore a node whose entry is gone.
    const entered = produce(result.doc, (d) => void pruneAssets(d))
    docs.load(entered)
    deps.sceneEntered(entered)
    const lock = await deps.acquireLock(result.sceneId)
    if (!lock.held) {
      docs.setReadOnly(true)
      rememberScene(result.sceneId)
      setView({ storage: scenes, assets, sceneId: result.sceneId, autosave: null, banner: READ_ONLY_BANNER, recovery: null, booting: false })
      return
    }
    live = { autosave: null, release: lock.release, sceneId: result.sceneId }
    const autosave = deps.createAutosave(scenes, result.sceneId)
    live = { ...live, autosave }
    rememberScene(result.sceneId)
    docs.setReadOnly(false)
    setView({ storage: scenes, assets, sceneId: result.sceneId, autosave, banner: notice, recovery: null, booting: false })
  }

  /** Saves the open scene, produces the next one, then swaps. A refusal changes nothing. */
  async function switchTo(storage: AppStorage, next: () => Promise<BootResult>) {
    const wasReadOnly = docs.isReadOnly()
    docs.setReadOnly(true) // no edit can arrive while the old scene is being saved
    let result: BootResult
    try {
      await settle()
      result = await next()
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
        setView({ booting: true })
        try {
          const storage = await deps.openStorage()
          app = storage
          notice = storage.movePending ? MOVE_PENDING_BANNER : null
          await enter(storage, await bootScene(storage.scenes, deps.now))
          booted = true
          setView({ bootFailed: false })
          await collectAssets(true)
        } catch (e) {
          dropAutosave()
          release()
          live = { autosave: null, release: () => {}, sceneId: null }
          app = null
          if (e instanceof StorageError && e.code === 'unavailable') {
            // Storage is absent or denied: nothing to lose and nothing to lock, so edit an in-memory scene.
            deps.resetEditor()
            const blank = createEmptyScene('Untitled scene', deps.now())
            docs.load(blank)
            deps.sceneEntered(blank)
            docs.setReadOnly(false)
            booted = true
            setView({ storage: null, assets: createMemoryAssets(), sceneId: null, autosave: null, recovery: null, bootFailed: false, banner: NO_STORAGE_BANNER, booting: false })
            return
          }
          // Anything else may be transient or a bug: keep the stored scene safe and offer Retry.
          console.error(e)
          docs.setReadOnly(true)
          setView({ storage: null, assets: null, sceneId: null, autosave: null, recovery: null, bootFailed: true, banner: BOOT_FAILED_BANNER, booting: false })
        }
      })
    },
    newScene(bounds) {
      return enqueue(async () => {
        if (app) await switchTo(app, () => createScene(app!.scenes, deps.now, bounds))
      })
    },
    openById(id) {
      return enqueue(async () => {
        if (app) await switchTo(app, () => openScene(app!.scenes, id))
      })
    },
    deleteCurrent() {
      return enqueue(async () => {
        const a = app
        const id = live.sceneId
        if (!a || id === null) return
        docs.setReadOnly(true)
        dropAutosave() // the scene is going away: never write it again
        await a.scenes.remove(id) // a failure lands in failure(), which releases the lock
        release()
        const [newest] = await a.scenes.list()
        await enter(a, newest ? await openScene(a.scenes, newest.id) : await createScene(a.scenes, deps.now))
        await collectAssets(false)
      })
    },
    deleteRecovered() {
      return enqueue(async () => {
        const a = app
        const recovery = view.recovery
        if (!a || !recovery) return
        // Take the scene's lock first: another tab may have it open. A failure is reported inside the dialog.
        const failed = () => setView({ recovery: { ...recovery, deleteFailed: true } })
        setView({ recovery: { ...recovery, deleteFailed: false } })
        const lock = await deps.acquireLock(recovery.sceneId)
        if (!lock.held) return failed()
        try {
          await a.scenes.remove(recovery.sceneId)
        } catch (e) {
          console.error(e)
          return failed()
        } finally {
          lock.release()
        }
        const [newest] = await a.scenes.list()
        await enter(a, newest ? await openScene(a.scenes, newest.id) : await createScene(a.scenes, deps.now))
        await collectAssets(false)
      })
    },
    flushNow() {
      void live.autosave?.flush()
    },
  }
}
