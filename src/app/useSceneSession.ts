import { useCallback, useEffect, useRef, useState } from 'react'
import { createEmptyScene } from '../core/schema/factory'
import { openStorage, StorageError, type SceneStorage } from '../storage'
import { createAutosave, type Autosave } from '../storage/autosave'
import { acquireSceneLock } from '../storage/sceneLock'
import { useDocumentStore } from '../store/documentStore'
import { useEditorStore } from '../store/editorStore'
import { bootScene, createScene, openScene, type BootResult } from './boot'

export type Recovery = Extract<BootResult, { kind: 'recovery' }>

export type SceneSession = {
  storage: SceneStorage | null
  sceneId: string | null
  autosave: Autosave | null
  banner: string | null
  recovery: Recovery | null
  newScene(): void
  openById(id: string): void
  deleteCurrent(): void
  startNewFromRecovery(): void
}

const READ_ONLY_BANNER = 'This scene is open in another tab. This tab is read-only.'
const NO_STORAGE_BANNER = 'This browser is not allowing storage. Your work will not be saved.'
const FAILED_BANNER = 'That did not work. Your current scene was not changed.'
const UNSAVED_BANNER = 'Your latest changes are not saved yet. Retry saving, then try again.'

class UnsavedChangesError extends Error {}
const now = () => Date.now()

type View = Pick<SceneSession, 'storage' | 'sceneId' | 'autosave' | 'banner' | 'recovery'>

/**
 * Boots from storage and owns the open scene's lifecycle: lock, autosave, recovery, switching.
 * Nothing is written while this tab is read-only or the recovery dialog is showing.
 */
export function useSceneSession(): SceneSession {
  const [view, setView] = useState<View>({ storage: null, sceneId: null, autosave: null, banner: null, recovery: null })
  const live = useRef<{ storage: SceneStorage | null; autosave: Autosave | null; release: () => void }>({ storage: null, autosave: null, release: () => {} })
  const queue = useRef<Promise<void>>(Promise.resolve())
  const booted = useRef(false)

  // Operations run one at a time so a quick double tap cannot interleave two switches.
  const enqueue = useCallback((task: () => Promise<void>) => {
    queue.current = queue.current.then(task).catch((e: unknown) => setView((v) => ({ ...v, banner: e instanceof UnsavedChangesError ? UNSAVED_BANNER : FAILED_BANNER })))
  }, [])

  const teardown = async (flush: boolean) => {
    const { autosave, release } = live.current
    if (autosave) {
      if (flush) {
        await autosave.flush()
        // Leaving now would discard edits that could not be written.
        if (autosave.getStatus() === 'error') throw new UnsavedChangesError()
      }
      autosave.dispose()
    }
    release()
    live.current = { ...live.current, autosave: null, release: () => {} }
  }

  const enter = async (storage: SceneStorage, result: BootResult) => {
    await teardown(true)
    const docs = useDocumentStore.getState()
    useEditorStore.setState({ selectedId: null, activeShotId: null })
    if (result.kind === 'recovery') {
      docs.setReadOnly(true)
      docs.load(createEmptyScene('Untitled scene', 0))
      setView({ storage, sceneId: null, autosave: null, banner: null, recovery: result })
      return
    }
    docs.load(result.doc)
    const lock = await acquireSceneLock(result.sceneId)
    if (!lock.held) {
      docs.setReadOnly(true)
      setView({ storage, sceneId: result.sceneId, autosave: null, banner: READ_ONLY_BANNER, recovery: null })
      return
    }
    docs.setReadOnly(false)
    const autosave = createAutosave({
      storage,
      sceneId: result.sceneId,
      getDoc: () => useDocumentStore.getState().doc,
      subscribeDoc: (cb) => useDocumentStore.subscribe((s, prev) => s.doc !== prev.doc && cb()),
      now,
    })
    live.current = { storage, autosave, release: lock.release }
    setView({ storage, sceneId: result.sceneId, autosave, banner: null, recovery: null })
  }

  useEffect(() => {
    if (booted.current) return
    booted.current = true
    enqueue(async () => {
      let storage: SceneStorage
      try {
        storage = await openStorage()
      } catch (e) {
        if (!(e instanceof StorageError && e.code === 'unavailable')) throw e
        setView((v) => ({ ...v, banner: NO_STORAGE_BANNER }))
        return
      }
      live.current.storage = storage
      try {
        await enter(storage, await bootScene(storage, now))
      } catch {
        // Storage opened but unusable (for example a first write failed): run in memory.
        live.current.storage = null
        setView((v) => ({ ...v, banner: NO_STORAGE_BANNER }))
      }
    })
    const flush = () => void live.current.autosave?.flush()
    const onVisibility = () => document.visibilityState === 'hidden' && flush()
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('pagehide', flush)
    // No cleanup of the session: it lives as long as the page.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- boots once; `enter` only touches refs and stable stores
  }, [enqueue])

  const withStorage = (task: (storage: SceneStorage) => Promise<void>) =>
    enqueue(async () => {
      const storage = live.current.storage
      if (storage) await task(storage)
    })

  return {
    ...view,
    newScene: () => withStorage(async (s) => enter(s, await createScene(s, now))),
    openById: (id) => withStorage(async (s) => enter(s, await openScene(s, id))),
    startNewFromRecovery: () => withStorage(async (s) => enter(s, await createScene(s, now))),
    deleteCurrent: () =>
      withStorage(async (s) => {
        const id = view.sceneId
        if (id === null) return
        await teardown(false)
        await s.remove(id)
        const [newest] = await s.list()
        await enter(s, newest ? await openScene(s, newest.id) : await createScene(s, now))
      }),
  }
}
