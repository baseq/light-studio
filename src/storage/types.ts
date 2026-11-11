/**
 * `assetIds` lists the assets the scene refers to. It is absent in summaries written by M0 (or by a tab still
 * running older code): that means "unknown", not "none". Display code may treat it as empty; garbage collection must not.
 */
export type SceneSummary = { id: string; title: string; modified: number; assetIds?: string[] }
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

/** Binary files (models, HDRIs) addressed by the SHA-256 of their bytes; shared between scenes. */
export interface AssetStorage {
  has(id: string): Promise<boolean>
  /** No-op if present. Rejects StorageError('quota') when the device is full. */
  put(id: string, data: Blob): Promise<void>
  /** Rejects StorageError('not-found'). */
  get(id: string): Promise<Blob>
  /** No error if absent. */
  remove(id: string): Promise<void>
  list(): Promise<string[]>
}

export type AppStorage = { scenes: SceneStorage; assets: AssetStorage }

/** Asset ids are lowercase hex SHA-256 digests; anything else is never a stored blob (and never a path). */
export const ASSET_ID = /^[0-9a-f]{64}$/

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
