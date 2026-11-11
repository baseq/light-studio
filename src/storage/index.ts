import { createIdbStorage } from './idbStorage'
import { createOpfsStorage } from './opfsStorage'
import { StorageError, type SceneStorage } from './types'

export { createIdbStorage, createOpfsStorage }
export * from './types'

export async function openStorage(): Promise<SceneStorage> {
  let storage: SceneStorage
  if (
    typeof navigator !== 'undefined' &&
    typeof navigator.storage?.getDirectory === 'function' &&
    typeof FileSystemFileHandle !== 'undefined' &&
    'createWritable' in FileSystemFileHandle.prototype
  ) {
    storage = createOpfsStorage(await navigator.storage.getDirectory())
  } else if (typeof indexedDB !== 'undefined') {
    storage = createIdbStorage()
  } else {
    throw new StorageError('unavailable', 'No supported storage is available')
  }
  void Promise.resolve(navigator.storage?.persist?.()).catch(() => undefined)
  return storage
}
