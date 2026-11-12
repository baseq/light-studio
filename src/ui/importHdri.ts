import { addAsset, setEnvironment } from '../core/scene/edit'
import { HDRI_TOO_LARGE_MESSAGE } from '../engine/assets/hdri'
import { useDocumentStore } from '../store/documentStore'

export const MAX_HDRI_BYTES = 100 * 1024 * 1024

export type ImportHdriResult = { ok: true; assetId: string } | { ok: false; message: string }

/** The part of the app's asset storage an import needs. (ui/ may not import storage/, so this is stated structurally.) */
export type ImportHdriAssets = { put(id: string, data: Blob): Promise<void> }

export type ImportHdriDeps = {
  assets: ImportHdriAssets
  /**
   * Checks that the bytes are an HDRI (Radiance or OpenEXR) that can light a scene and says which. Rejects when they are not, with an error
   * whose `code` is 'too-large' for an image beyond the size limit.
   */
  parseHdri(data: ArrayBuffer): Promise<{ ext: 'hdr' | 'exr' }>
  /** Lowercase hex SHA-256 of the bytes. */
  hash(data: ArrayBuffer): Promise<string>
}

const MESSAGES = {
  tooLarge: 'That file is larger than 100 MB.',
  unreadable: 'That file could not be read as an HDRI image.',
  tooLargeImage: HDRI_TOO_LARGE_MESSAGE,
  noSpace: 'There is not enough storage space for that file.',
  notSaved: 'That file could not be saved.',
  readOnly: 'This scene cannot be changed right now.',
  sceneChanged: 'The scene changed while the file was being read. Nothing was imported.',
} as const

const fail = (message: string): ImportHdriResult => ({ ok: false, message })

const isQuota = (e: unknown) => typeof e === 'object' && e !== null && ((e as { code?: unknown }).code === 'quota' || (e as { name?: unknown }).name === 'QuotaExceededError')

/**
 * Checks the file first (so an unreadable one leaves nothing behind), then stores it and, in one history entry, adds it to the
 * scene's assets and makes it the environment. Nothing photometric is stored: the image is measured when it is loaded. The illuminance is kept, except that a scene at 0 lux gets 10000 so the image is visible.
 */
export async function importHdriFile(file: File, deps: ImportHdriDeps): Promise<ImportHdriResult> {
  const docs = useDocumentStore.getState()
  if (docs.readOnly) return fail(MESSAGES.readOnly)
  // The scene this import is for. If another one is loaded meanwhile, nothing is added to it (the stored blob, if any, is collected later).
  const generation = docs.loadGeneration()
  if (file.size > MAX_HDRI_BYTES) return fail(MESSAGES.tooLarge)

  let data: ArrayBuffer
  try {
    data = await file.arrayBuffer()
  } catch {
    return fail(MESSAGES.unreadable)
  }
  let parsed: { ext: 'hdr' | 'exr' }
  let id: string
  try {
    parsed = await deps.parseHdri(data)
    id = await deps.hash(data)
  } catch (e) {
    return fail((e as { code?: unknown } | null)?.code === 'too-large' ? MESSAGES.tooLargeImage : MESSAGES.unreadable)
  }

  try {
    await deps.assets.put(id, new Blob([data]))
  } catch (e) {
    return fail(isQuota(e) ? MESSAGES.noSpace : MESSAGES.notSaved)
  }
  if (useDocumentStore.getState().loadGeneration() !== generation) return fail(MESSAGES.sceneChanged)
  if (useDocumentStore.getState().readOnly) return fail(MESSAGES.readOnly)
  docs.apply((d) => {
    addAsset(d, { id, kind: 'hdri', name: file.name, ext: parsed.ext, bytes: file.size })
    setEnvironment(d, { source: { kind: 'asset', assetId: id }, ...(d.environment.illuminanceLux === 0 ? { illuminanceLux: 10000 } : {}) })
  })
  return { ok: true, assetId: id }
}
