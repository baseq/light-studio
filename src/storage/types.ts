export type SceneSummary = { id: string; title: string; modified: number }
/** `unavailable`: storage is absent or denied. `failed`: storage exists but could not be opened. */
export type StorageErrorCode = 'quota' | 'unavailable' | 'not-found' | 'failed'

export class StorageError extends Error {
  code: StorageErrorCode
  constructor(code: StorageErrorCode, message: string) {
    super(message)
    this.code = code
    this.name = 'StorageError'
  }
}

export interface SceneStorage {
  /** Newest modified first. */
  list(): Promise<SceneSummary[]>
  /** Rejects StorageError('not-found'). */
  read(id: string): Promise<string>
  /** Rejects StorageError('quota') on QuotaExceededError. */
  write(summary: SceneSummary, text: string): Promise<void>
  /** No error if absent. */
  remove(id: string): Promise<void>
}

export function isQuotaError(e: unknown): boolean {
  return (
    typeof e === 'object' &&
    e !== null &&
    ((e as { name?: unknown }).name === 'QuotaExceededError' ||
      (e as { code?: unknown }).code === 22)
  )
}

export function toStorageError(e: unknown): unknown {
  if (e instanceof StorageError) return e
  if (isQuotaError(e)) return new StorageError('quota', 'Storage quota exceeded')
  return e
}

export function byNewest(a: SceneSummary, b: SceneSummary): number {
  return b.modified - a.modified
}
