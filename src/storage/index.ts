import { createIdbStorage } from './idbStorage'
import { createOpfsStorage } from './opfsStorage'
import { StorageError, type SceneStorage } from './types'

export { createIdbStorage, createOpfsStorage }
export * from './types'

function opfsSupported(): boolean {
  return (
    typeof navigator !== 'undefined' &&
    typeof navigator.storage?.getDirectory === 'function' &&
    typeof FileSystemFileHandle !== 'undefined' &&
    'createWritable' in FileSystemFileHandle.prototype
  )
}

export async function openStorage(): Promise<SceneStorage> {
  let storage: SceneStorage | undefined
  if (opfsSupported()) {
    try {
      storage = createOpfsStorage(await navigator.storage.getDirectory())
    } catch {
      // OPFS blocked (for example a SecurityError in private modes): fall back.
    }
  }
  if (!storage) {
    if (typeof indexedDB === 'undefined') {
      throw new StorageError('unavailable', 'No supported storage is available')
    }
    storage = createIdbStorage()
  }
  try {
    void Promise.resolve(navigator.storage?.persist?.()).catch(() => undefined)
  } catch {
    // persist() is best effort
  }
  return storage
}
