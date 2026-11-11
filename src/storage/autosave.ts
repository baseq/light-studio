import type { SceneDocument } from '../core/schema/types'
import { serializeScene } from '../core/schema/parse'
import type { SceneStorage } from './types'

export type SaveStatus = 'saved' | 'dirty' | 'saving' | 'error'
export type Autosave = {
  getStatus(): SaveStatus
  subscribe(listener: (s: SaveStatus) => void): () => void
  flush(): Promise<void>
  dispose(): void
}

export function createAutosave(opts: {
  storage: SceneStorage
  sceneId: string
  getDoc: () => SceneDocument
  subscribeDoc: (onChange: () => void) => () => void
  now: () => number
  delayMs?: number
  /** A save is forced this long after the first unsaved change, however often the debounce restarts. */
  maxWaitMs?: number
}): Autosave {
  const delay = opts.delayMs ?? 1000
  const maxWait = opts.maxWaitMs ?? 5000
  const listeners = new Set<(s: SaveStatus) => void>()
  let status: SaveStatus = 'saved'
  let dirty = false
  let timer: ReturnType<typeof setTimeout> | undefined
  let maxTimer: ReturnType<typeof setTimeout> | undefined
  let current: Promise<void> | undefined
  let disposed = false

  const setStatus = (s: SaveStatus) => {
    if (s === status) return
    status = s
    for (const l of [...listeners]) l(s)
  }
  const clearTimer = () => {
    if (timer !== undefined) clearTimeout(timer)
    timer = undefined
  }
  const clearMaxTimer = () => {
    if (maxTimer !== undefined) clearTimeout(maxTimer)
    maxTimer = undefined
  }
  const schedule = () => {
    clearTimer()
    timer = setTimeout(() => void save(), delay)
    maxTimer ??= setTimeout(() => void save(), maxWait)
  }

  function save(): Promise<void> {
    if (current) return current
    clearTimer()
    clearMaxTimer()
    dirty = false
    setStatus('saving')
    const doc = opts.getDoc()
    const modified = opts.now()
    const run = (async () => {
      try {
        await opts.storage.write(
          { id: opts.sceneId, title: doc.metadata.title, modified },
          serializeScene(doc, modified),
        )
        if (dirty) {
          setStatus('dirty')
          if (!disposed) schedule()
        } else setStatus('saved')
      } catch {
        dirty = true
        setStatus('error')
      } finally {
        current = undefined
      }
    })()
    current = run
    return run
  }

  const unsubscribe = opts.subscribeDoc(() => {
    if (disposed) return
    dirty = true
    if (current) return // the running save schedules a follow-up when it ends
    setStatus('dirty')
    schedule()
  })

  return {
    getStatus: () => status,
    subscribe(listener) {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    async flush() {
      if (current) await current
      if (disposed) return
      if (dirty || status === 'error' || status === 'dirty') await save()
    },
    dispose() {
      disposed = true
      clearTimer()
      clearMaxTimer()
      unsubscribe()
      listeners.clear()
    },
  }
}
