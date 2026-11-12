export type SceneSummary = { id: string; title: string; modified: number }
/** `unavailable`: storage is absent or denied. `failed`: storage exists but could not be opened. */
export type StorageErrorCode = 'quota' | 'unavailable' | 'not-found' | 'failed'

/** Why a 'failed' open failed, where the app shows something specific: 'copy-incomplete', the scenes kept in IndexedDB could not all be copied to OPFS. */
export type StorageFailureReason = 'copy-incomplete'

export class StorageError extends Error {
  code: StorageErrorCode
  reason: StorageFailureReason | undefined
  constructor(code: StorageErrorCode, message: string, reason?: StorageFailureReason) {
    super(message)
    this.code = code
    this.reason = reason
    this.name = 'StorageError'
  }
}

export interface SceneStorage {
  /** Newest modified first. */
  list(): Promise<SceneSummary[]>
  /** The id of every stored scene, from the files or records themselves rather than any index. */
  listIds(): Promise<string[]>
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
  /** When the blob was stored, in ms since the epoch. Rejects StorageError('not-found'). */
  storedAt(id: string): Promise<number>
}

export type AppStorage = { scenes: SceneStorage; assets: AssetStorage }

/** Asset ids are lowercase hex SHA-256 digests; anything else is never a stored blob (and never a path). */
export const ASSET_ID = /^[0-9a-f]{64}$/

/** SHA-256 of no bytes: the one asset whose file is legitimately zero-size. */
export const EMPTY_ASSET_ID = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'

/** Every backend's `put` refuses anything that is not a digest. */
export function assertAssetId(id: string): void {
  if (!ASSET_ID.test(id)) throw new StorageError('failed', `Not a valid asset id: ${id}`)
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
