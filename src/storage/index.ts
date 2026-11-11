import { createIdbStorage } from './idbStorage'
import { createOpfsStorage } from './opfsStorage'
import { StorageError, type SceneStorage } from './types'

export { createIdbStorage, createOpfsStorage }
export * from './types'

/** The backend last opened successfully, so a transient failure or a new browser feature never silently swaps it. */
export const BACKEND_KEY = 'light-studio:storageBackend'
type Backend = 'opfs' | 'idb'

/** Errors a browser raises when the user or a policy blocks site data. */
const DENIAL_NAMES = new Set(['SecurityError', 'NotAllowedError', 'InvalidStateError'])

function isDenial(e: unknown): boolean {
  return typeof e === 'object' && e !== null && DENIAL_NAMES.has((e as { name?: unknown }).name as string)
}

function rememberedBackend(): Backend | null {
  try {
    const v = localStorage.getItem(BACKEND_KEY)
    return v === 'opfs' || v === 'idb' ? v : null
  } catch {
    return null
  }
}

function rememberBackend(b: Backend): void {
  try {
    localStorage.setItem(BACKEND_KEY, b)
  } catch {
    // Without the memory a later boot may pick differently; nothing else depends on it.
  }
}

function opfsSupported(): boolean {
  return (
    typeof navigator !== 'undefined' &&
    typeof navigator.storage?.getDirectory === 'function' &&
    typeof FileSystemFileHandle !== 'undefined' &&
    'createWritable' in FileSystemFileHandle.prototype
  )
}

/** Opens OPFS for real: the listing reads (and if needed creates) the scenes folder. */
async function openOpfs(): Promise<SceneStorage> {
  const storage = createOpfsStorage(await navigator.storage.getDirectory())
  await storage.list()
  return storage
}

/** Copies IndexedDB scenes that OPFS does not have (by id). The IndexedDB copies are kept. */
async function copyIdbInto(opfs: SceneStorage): Promise<void> {
  if (typeof indexedDB === 'undefined') return
  const idb = createIdbStorage()
  const have = new Set((await opfs.list()).map((s) => s.id))
  for (const summary of await idb.list()) {
    if (have.has(summary.id)) continue
    await opfs.write(summary, await idb.read(summary.id))
  }
}

async function openIdb(): Promise<SceneStorage> {
  if (typeof indexedDB === 'undefined') throw new StorageError('unavailable', 'No supported storage is available')
  const storage = createIdbStorage()
  try {
    await storage.list()
  } catch (e) {
    if (isDenial(e)) throw new StorageError('unavailable', 'This browser is not allowing storage')
    throw new StorageError('failed', `Could not open IndexedDB: ${String(e)}`)
  }
  return storage
}

/**
 * Opens the scene storage: OPFS where the browser supports it, else IndexedDB.
 * Rejects StorageError('unavailable') when storage is absent or denied, and StorageError('failed')
 * for any other failure, including OPFS failing after it was used before (falling back would hide every scene).
 */
export async function openStorage(): Promise<SceneStorage> {
  const remembered = rememberedBackend()
  let storage: SceneStorage | undefined
  if (opfsSupported()) {
    try {
      storage = await openOpfs()
    } catch (e) {
      if (remembered === 'opfs') throw new StorageError('failed', `Could not open OPFS: ${String(e)}`)
      // First use, or IndexedDB was used before: fall back to IndexedDB.
    }
    if (storage && remembered !== 'opfs') {
      try {
        await copyIdbInto(storage)
        rememberBackend('opfs')
      } catch {
        // Not recorded, so the copy is tried again on the next boot. OPFS itself works.
      }
    }
  } else if (remembered === 'opfs') {
    throw new StorageError('failed', 'OPFS was used before but is no longer available')
  }
  if (!storage) {
    storage = await openIdb()
    rememberBackend('idb')
  }
  try {
    void Promise.resolve(navigator.storage?.persist?.()).catch(() => undefined)
  } catch {
    // persist() is best effort
  }
  return storage
}
