import { useEffect, useSyncExternalStore } from 'react'
import { openStorage } from '../storage'
import { createAutosave } from '../storage/autosave'
import { acquireSceneLock } from '../storage/sceneLock'
import { useDocumentStore } from '../store/documentStore'
import { useEditorStore, viewModeFor } from '../store/editorStore'
import { createSceneSession, type SceneSession, type SessionView } from './sceneSession'

export type { Recovery } from './sceneSession'

// Read-only until a scene has been entered, so nothing can be edited and then dropped.
useDocumentStore.getState().setReadOnly(true)

const session = createSceneSession({
  openStorage,
  acquireLock: acquireSceneLock,
  createAutosave: (storage, sceneId) =>
    createAutosave({
      storage,
      sceneId,
      getDoc: () => useDocumentStore.getState().doc,
      subscribeDoc: (cb) => useDocumentStore.subscribe((s, prev) => s.doc !== prev.doc && cb()),
      now: () => Date.now(),
    }),
  docs: {
    load: (doc) => useDocumentStore.getState().load(doc),
    setReadOnly: (on) => useDocumentStore.getState().setReadOnly(on),
    isReadOnly: () => useDocumentStore.getState().readOnly,
  },
  resetEditor: () => useEditorStore.setState({ selectedId: null, activeShotId: null, typedRotations: {} }),
  sceneEntered: (doc) => useEditorStore.getState().setViewMode(viewModeFor(doc)),
  now: () => Date.now(),
})

let booted = false

/** The page's one scene session, booted on first use. */
export function useSceneSession(): SessionView & Pick<SceneSession, 'newScene' | 'openById' | 'deleteCurrent' | 'deleteRecovered'> & { startNewFromRecovery(): Promise<void>; retryBoot(): Promise<void> } {
  const view = useSyncExternalStore(session.subscribe, session.getView)
  useEffect(() => {
    if (booted) return
    booted = true
    void session.boot()
    const flush = () => session.flushNow()
    document.addEventListener('visibilitychange', () => document.visibilityState === 'hidden' && flush())
    window.addEventListener('pagehide', flush)
  }, [])
  return { ...view, newScene: session.newScene, openById: session.openById, deleteCurrent: session.deleteCurrent, deleteRecovered: session.deleteRecovered, startNewFromRecovery: () => session.newScene(), retryBoot: session.boot }
}
